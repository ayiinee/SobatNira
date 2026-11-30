"""Bounded parallel or serial preprocessing for private train/development assets."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from importlib.metadata import version
import json
from math import isfinite
import os
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from threading import Lock
from time import perf_counter, process_time
from zlib import ZLIB_RUNTIME_VERSION

import cv2
import numpy as np
import psutil

from ocr_image_quality import assess
from pr05b_dataset import private_path
from pr05c_lab import METHODS, RECIPE_VERSION, recipe, transform_status
from pr05d_intake import DatasetError, encoded_image, source_bytes

MIB = 1024 * 1024
MAX_WORKERS = 4
MEMORY_PER_PIXEL = 256
WORKER_FIXED_BYTES = 32 * MIB
CACHE_SCHEMA = 1
PREPARE_LOCK = Lock()
PNG_OPTIONS = {"format": "PNG", "compress_level": 6}


def digest(data):
    return sha256(data).hexdigest()


def runtime_versions():
    return {"opencv": cv2.__version__, "opencv_build_sha256": digest(cv2.getBuildInformation().encode()),
            "numpy": np.__version__, "pillow": version("Pillow"), "zlib": ZLIB_RUNTIME_VERSION}


def recipe_fingerprint():
    # Hash the code that defines fixed parameters, quality-dependent selection and mapping.
    directory = Path(__file__).resolve().parent
    names = ("pr05d_preprocess.py", "pr05c_lab.py", "ocr_image_enhancement.py", "ocr_image_quality.py", "ocr_lab_images.py")
    return {name: digest((directory / name).read_bytes()) for name in names}


def cache_identity(asset, raster_hash, runtime):
    return {
        "schema": CACHE_SCHEMA, "source_sha256": asset["asset_sha256"], "source_raster_sha256": raster_hash,
        "source_size": asset["image_dimensions"], "source_encoding": asset["format"],
        "recipe_version": RECIPE_VERSION, "recipes": list(METHODS), "parameter_code": recipe_fingerprint(),
        "dependencies": runtime, "config": {"png": PNG_OPTIONS, "opencv_threads": 1},
    }


def serialized(data):
    return json.dumps(data, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(",", ":"))


def regular_file(path):
    if path.is_symlink() or not path.is_file():
        raise DatasetError("PREPROCESSING_CACHE_INVALID")
    return path


def variant_matrices(inverse, forward):
    matrices = tuple(np.asarray(value, dtype=float) for value in (inverse, forward))
    if any(value.shape != (3, 3) or not np.isfinite(value).all() for value in matrices):
        raise DatasetError("INVALID_VARIANT_TRANSFORM")
    if not np.allclose(matrices[0] @ matrices[1], np.eye(3), rtol=0, atol=1e-7):
        raise DatasetError("INVALID_VARIANT_TRANSFORM")
    return [value.tolist() for value in matrices]


def replay_cache(entry, staging, identity):
    try:
        if entry.resolve() != entry or not entry.is_dir():
            raise DatasetError("PREPROCESSING_CACHE_INVALID")
        record = json.loads(regular_file(entry / "cache.json").read_bytes())
        payload = record["payload"]
        if (record["payload_sha256"] != digest(serialized(payload).encode()) or payload["identity"] != identity
                or [item["method"] for item in payload["variants"]] != list(METHODS)):
            raise DatasetError("PREPROCESSING_CACHE_INVALID")
        for method, item in zip(METHODS, payload["variants"], strict=True):
            name = f"{method}.png"
            if (item["file"] != name or item["transform_status"] not in {"CONTROL", "APPLIED", "SKIPPED"}
                    or item["source_sha256"] != identity["source_sha256"]):
                raise DatasetError("PREPROCESSING_CACHE_INVALID")
            variant_matrices(item["derived_to_source"], item["source_to_derived"])
            copyfile(regular_file(entry / name), staging / name)
            if digest((staging / name).read_bytes()) != item["derived_sha256"]:
                raise DatasetError("PREPROCESSING_CACHE_INVALID")
        return payload["quality"], payload["variants"]
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        raise DatasetError("PREPROCESSING_CACHE_INVALID") from None


def save_cache(cache_root, entry, source, identity, quality, variants):
    payload = {"identity": identity, "quality": quality, "variants": variants}
    record = {"payload": payload, "payload_sha256": digest(serialized(payload).encode())}
    with TemporaryDirectory(prefix=".pr05d-cache-", dir=cache_root) as temp:
        staging = Path(temp) / "entry"
        staging.mkdir()
        for item in variants:
            copyfile(source / item["file"], staging / item["file"])
        (staging / "cache.json").write_text(serialized(record), encoding="utf-8")
        try:
            staging.rename(entry)
        except OSError:
            if not entry.exists():
                raise


def render_variants(original, original_hash, source_sha, staging, workers):
    quality = assess(original)

    def render(method):
        variant = recipe(original.copy(), method, quality)
        output_hash = digest(variant.image.tobytes())
        inverse, forward = variant_matrices(variant.to_source, np.linalg.inv(variant.to_source))
        path = staging / f"{method}.png"
        variant.image.info.clear()
        variant.image.save(path, **PNG_OPTIONS)
        status = transform_status(method, variant, original, output_hash, original_hash)
        return {"method": method, "transform_status": status, "file": path.name,
                "source_sha256": source_sha, "derived_sha256": digest(path.read_bytes()), "derived_raster_sha256": output_hash,
                "derived_size": list(variant.image.size), "parameters": variant.transform,
                "derived_to_source": inverse, "source_to_derived": forward,
                "coordinate_space": "ORIGINAL_IMAGE_NORMALIZED", "ocr_status": "NOT_RUN"}

    try:
        if workers == 1:
            variants = [render(method) for method in METHODS]
        else:
            with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="pr05d-recipe") as pool:
                futures = [pool.submit(render, method) for method in METHODS]
                try:
                    variants = [future.result() for future in futures]
                except Exception:
                    for future in futures:
                        future.cancel()
                    raise
    except Exception:
        raise DatasetError("PREPROCESSING_RECIPE_FAILED") from None
    return quality.record(), variants


def prepare(asset, output, *, workers=2, memory_mib=512, cache_dir=None):
    if asset["split"] not in {"train", "development"}:
        raise DatasetError("PREPROCESSING_TRAIN_DEV_ONLY")
    if type(workers) is not int or not 1 <= workers <= MAX_WORKERS or type(memory_mib) is not int or memory_mib < 1:
        raise DatasetError("INVALID_RESOURCE_BUDGET")
    width, height = asset["image_dimensions"]
    per_worker = width * height * MEMORY_PER_PIXEL + WORKER_FIXED_BYTES
    reserved = width * height * 64 + 64 * MIB
    available = min(memory_mib * MIB, psutil.virtual_memory().available // 2)
    cpu_limit = os.process_cpu_count() or 1
    effective = min(workers, cpu_limit, max(0, (available - reserved) // per_worker))
    if effective < 1:
        raise DatasetError("PREPROCESSING_MEMORY_BUDGET_TOO_SMALL")

    source = private_path(asset["path"])
    output = private_path(output)
    if output.exists() or not output.parent.is_dir():
        raise DatasetError("PREPROCESSING_OUTPUT_UNAVAILABLE")
    cache = private_path(cache_dir) if cache_dir is not None else None
    if cache is not None and (cache.is_relative_to(output) or output.is_relative_to(cache)
                              or source.is_relative_to(cache) or cache.is_relative_to(source)):
        raise DatasetError("PREPROCESSING_CACHE_MUST_BE_SEPARATE")
    if cache is not None:
        cache.mkdir(exist_ok=True)

    start, cpu = perf_counter(), process_time()
    original = encoded_image(source, asset["asset_sha256"], asset["format"])
    if original.size != (width, height):
        raise DatasetError("IMAGE_DIMENSIONS_MISMATCH")
    raster_hash = digest(original.tobytes())
    runtime = runtime_versions()
    identity = cache_identity(asset, raster_hash, runtime)
    key = digest(serialized(identity).encode()) if cache is not None else None
    entry = cache / key if cache is not None else None
    cache_status = "OFF" if entry is None else "HIT" if entry.exists() else "MISS"

    with TemporaryDirectory(prefix=".pr05d-output-", dir=output.parent) as temp:
        staging = Path(temp) / "variants"
        staging.mkdir()
        try:
            if cache_status == "HIT":
                quality, variants = replay_cache(entry, staging, identity)
            else:
                # OpenCV's thread setting is process-global. This private runner holds it
                # only while executing transforms and restores it even if a recipe fails.
                with PREPARE_LOCK:
                    previous_threads = cv2.getNumThreads()
                    try:
                        cv2.setNumThreads(1)
                        quality, variants = render_variants(original, raster_hash, asset["asset_sha256"], staging, effective)
                    finally:
                        cv2.setNumThreads(previous_threads)
        finally:
            source_bytes(source, asset["asset_sha256"])
            if digest(original.tobytes()) != raster_hash:
                raise DatasetError("SOURCE_CHANGED_DURING_PREPROCESSING")
        if cache_status == "MISS":
            save_cache(cache, entry, staging, identity, quality, variants)
        report = {
            "status": "PASS", "image_id": asset["image_id"], "physical_document_id": asset["physical_document_id"],
            "source_pixel_raster_sha256": raster_hash, "recipe_version": RECIPE_VERSION, "quality": quality,
            "runtime": runtime, "variant_cache": cache_status, "cache_key": key,
            "resources": {"requested_workers": workers, "effective_workers": 0 if cache_status == "HIT" else effective,
                          "cpu_limit": cpu_limit, "budget_mib": memory_mib,
                          "estimated_working_bytes": reserved + effective * per_worker},
            "timings": {"wall_ms": (perf_counter() - start) * 1000, "cpu_ms": (process_time() - cpu) * 1000,
                        "rss_bytes_at_completion": psutil.Process().memory_info().rss},
            "transform_counts": dict(Counter(item["transform_status"] for item in variants)),
            "variants": [{**item, "source_image_id": asset["image_id"],
                          **({"original_transform_status": item["transform_status"], "transform_status": "CACHE_REPLAY"}
                             if cache_status == "HIT" else {})} for item in variants],
        }
        (staging / "variants.json").write_text(json.dumps(report, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        if output.exists():
            raise DatasetError("PREPROCESSING_OUTPUT_UNAVAILABLE")
        staging.rename(output)
    return report
