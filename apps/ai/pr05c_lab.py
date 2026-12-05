"""Offline PaddleOCR experiments with distinct color and text paths."""
from argparse import ArgumentParser
from collections import Counter
from dataclasses import asdict
from hashlib import sha256
from importlib.metadata import version
import json
import os
from pathlib import Path
from time import perf_counter, process_time

import cv2 as cv
import numpy as np
import psutil

from ocr_adaptive_research import PageCache, run_crops
from ocr_image_enhancement import Variant, enhance
from ocr_image_quality import assess
from ocr_lab_images import bounds, point
from ocr_layout_first import detect, structure
from ocr_parser import Token, extract, extracted_fields
from ocr_production_integration import PaddleRaster, apply_sticky_identity
from ocr_service import NOTE_SCHEMA_VERSION, NOTE_TEMPLATE_VERSION, decode_image
from ocr_table_geometry import project_box
from pr05b_dataset import experiment_reference, private_path, read, validate_inventory
from pr05c_metrics import METRIC_VERSION, score_run

METHODS = ("rgb", "grayscale", "clahe", "illumination", "adaptive", "denoise", "sharpen",
           "deskew", "perspective", "combined")
RECIPE_VERSION = "pr05c-v1"


class TimedReader:
    def __init__(self, worker):
        self.worker = worker
        self.calls = []

    def cache_identity(self):
        return self.worker.cache_identity()

    def run(self, raster):
        start = perf_counter()
        result = self.worker.run(raster)
        self.calls.append(elapsed(start))
        return result


def quality_report(image, quality):
    rgb = np.asarray(image)
    gray = cv.cvtColor(rgb, cv.COLOR_RGB2GRAY)
    residual = gray.astype(float) - cv.medianBlur(gray, 3)
    flat = np.abs(cv.Laplacian(gray, cv.CV_64F, ksize=1)) <= 4
    hsv = cv.cvtColor(rgb, cv.COLOR_RGB2HSV)
    return {**quality.record(), "brightness_mean": float(gray.mean()),
            "flat_noise_p90": float(np.percentile(np.abs(residual[flat]), 90)) if flat.any() else None,
            "noise_sample_fraction": float(flat.mean()), "black_clipping_fraction": float((gray <= 2).mean()),
            "white_clipping_fraction": float((gray >= 253).mean()),
            "color_fraction": float(((hsv[:, :, 1] >= 55) & (hsv[:, :, 2] >= 65)).mean()),
            "frame_edges_with_ink": {key: float((part < 100).mean()) for key, part in
                (("top", gray[0]), ("bottom", gray[-1]), ("left", gray[:, 0]), ("right", gray[:, -1]))}}


def recipe(original, method, quality):
    if method != "combined":
        return enhance(original, method, quality)
    order = (("illumination", "clahe") if "illumination" in quality.candidates else
             ("denoise", "sharpen") if "sharpen" in quality.candidates else ())
    if not order:
        return Variant(original.copy(), {"steps": [], "skip": "No applicable quality cue"}, applied=False)
    result, steps = original, []
    for name in order:
        variant = enhance(result, name, quality)
        steps.append({"method": name, **variant.transform})
        result = variant.image
    return Variant(result, {"steps": steps})


def project_ocr(words, matrix, size):
    tokens = []
    for text, confidence, polygon in words:
        box = bounds([point(matrix, *p) for p in polygon], size)
        if box is not None:
            tokens.append(Token(text, confidence, box))
    return tokens


def region_color(original, box):
    if box is None:
        return None
    x, y, w, h = box
    left, right = round(x * original.width), round((x+w) * original.width)
    top, bottom = round(y * original.height), round((y+h) * original.height)
    rgb = np.asarray(original)[top:bottom, left:right]
    if not rgb.size:
        return None
    hsv = cv.cvtColor(rgb, cv.COLOR_RGB2HSV)
    strong = hsv[:, :, 0][(hsv[:, :, 1] >= 55) & (hsv[:, :, 2] >= 65)]
    if len(strong) < .05 * rgb.shape[0] * rgb.shape[1]:
        return None
    hue = np.median(strong)
    if 16 <= hue <= 38:
        return "YELLOW"
    if 39 <= hue <= 90:
        return "GREEN"
    return "OTHER"


def prediction_geometry(original, note, layout):
    note = note or {}
    block_records, row_records, stickies = [], [], []
    for index, block in enumerate(note.get("cane_blocks", [])):
        group = layout.groups[index] if layout else None
        data = [c for c in layout.columns if c.key != "cane_label"] if group else []
        hasil = next((column for column in data if column.key == "hasil_kg"), None)
        left, right = (min(c.left for c in data), max(c.right for c in data)) if data else (0, 0)

        def source(box):
            return project_box(box, layout.frame.to_source, layout.frame.raster.size, original.size)

        block_box = (source((left, group.rows[0].top, right-left, group.rows[-1].bottom-group.rows[0].top))
                     if data else None)
        block_records.append({"source_bbox":block_box,"block_reference":block.get("block_reference")})
        for row_index, row in enumerate(block["batches"]):
            fields = {name.rsplit(".",1)[-1]:value for name,value in extracted_fields(row)}
            physical = group.rows[row_index] if group else None
            row_box = source((left,physical.top,right-left,physical.bottom-physical.top)) if data else None
            anchor = (source((hasil.left,physical.top,hasil.right-hasil.left,physical.bottom-physical.top))
                      if hasil else None)
            row_records.append({"source_bbox":row_box,"hasil_anchor":anchor,"block_index":index,
                                "row_reference":row.get("row_reference"),"fields":fields})
    if layout:
        for region in layout.diagnostics["sticky_regions"]:
            box = project_box(region, layout.frame.to_source, layout.frame.raster.size, original.size)
            if box:
                stickies.append({"source_bbox":box,"color":region_color(original,box)})
    return {"rows":row_records,"blocks":block_records,"stickies":stickies,
            "header":{name.rsplit(".",1)[-1]:value for name,value in extracted_fields(note.get("header",{}))}}


def layout_evaluation(original, tokens, doc_type, image_id, quality, reader, use_crops, reference):
    layout, crop = None, None
    proposed = detect(original, tokens) if doc_type == "PRODUCTION_NOTE" else None
    if proposed and proposed.groups:
        layout = proposed
        if use_crops:
            crop = run_crops(layout, reader, image_id, quality, "fixed-reuse")
        note = structure(layout, image_id)
        apply_sticky_identity(layout, note, image_id)
    else:
        note = extract(tokens, image_id, NOTE_SCHEMA_VERSION, NOTE_TEMPLATE_VERSION, original, doc_type)
    predictions = prediction_geometry(original, note, layout)
    scores = score_run(reference, tokens, predictions, image_id)
    return {"layout": layout.diagnostics if layout else None,
            "rejected_layout": proposed.diagnostics if proposed and not layout else None,
            "crop": crop, "metrics": scores, "note": note,"predictions":predictions}


def digest(content):
    return sha256(content).hexdigest()


def transform_status(method, variant, original, raster_hash, source_raster_hash):
    if method == "rgb":
        return "CONTROL"
    changed = (raster_hash != source_raster_hash or variant.image.size != original.size
               or not np.allclose(variant.to_source, np.eye(3)))
    return "APPLIED" if variant.applied and changed else "SKIPPED"


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, allow_nan=False, default=str) + "\n", encoding="utf-8")


def elapsed(start):
    return (perf_counter() - start) * 1000


def native_reader():
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK"] = "true"
    path = os.environ.get("PADDLE_PDX_CACHE_HOME")
    if not path:
        raise ValueError("Set PADDLE_PDX_CACHE_HOME to the preprovisioned offline model cache")
    for model in ("PP-OCRv6_medium_det", "PP-OCRv6_medium_rec"):
        directory = Path(path) / "official_models" / model
        if not all((directory / name).is_file() for name in ("inference.json", "inference.yml", "inference.pdiparams")):
            raise ValueError(f"Offline model missing: {model}")
    return PaddleRaster()


def benchmark(asset, output, reference, methods, *, use_crops=True, cache=False, reader=None):
    path = private_path(asset["path"])
    before = path.read_bytes()
    expected = asset["asset_sha256"]
    if digest(before) != expected:
        raise ValueError("Source checksum mismatch")
    if reference and (reference.get("image_id"), reference.get("source_sha256")) != (asset["image_id"], expected):
        raise ValueError("Reference is bound to a different original image")
    start = perf_counter()
    original = decode_image(before, {"PNG": "image/png", "JPEG": "image/jpeg"}[asset["format"]])
    decode_ms = elapsed(start)
    start = perf_counter()
    quality = assess(original)
    report_quality = quality_report(original, quality)
    quality_ms = elapsed(start)
    output = private_path(output)
    output.mkdir(parents=True, exist_ok=False)
    worker = TimedReader(native_reader() if reader is None else reader)
    page_cache = PageCache(worker)
    warmup = perf_counter()
    identity = worker.cache_identity()
    report = {
        "status": "RUNNING", "image_id": asset["image_id"], "physical_document_id": asset["physical_document_id"],
        "source_sha256": expected, "source_size": original.size, "layout_color_raster_sha256": digest(original.tobytes()),
        "data_scope": asset["data_scope"], "recipe_version": RECIPE_VERSION, "metric_version":METRIC_VERSION,"decode_ms": decode_ms,
        "quality_ms": quality_ms, "quality": report_quality, "engine_warmup_ms": elapsed(warmup), "engine_identity": identity,
        "dependency_versions": {"opencv": cv.__version__, "pillow": version("Pillow")}, "variants": [],
    }
    try:
        repeats = Counter()
        for method in methods:
            cpu, wall = process_time(), perf_counter()
            start = perf_counter()
            variant = recipe(original, method, quality)
            prep_ms = elapsed(start)
            repeats[method] += 1
            name = method if repeats[method] == 1 else f"{method}-{repeats[method]}"
            variant_path = output / f"{name}.png"
            variant.image.save(variant_path)
            raster_hash = digest(variant.image.tobytes())
            status = transform_status(method, variant, original, raster_hash, report["layout_color_raster_sha256"])
            transform = {
                "method":method,"transform_status":status,"parameters":variant.transform,
                "derived_file":variant_path.name,"derived_sha256":digest(variant_path.read_bytes()),
                "derived_raster_sha256":raster_hash,"derived_size":variant.image.size,
                "source_to_derived":np.linalg.inv(variant.to_source).tolist(),"derived_to_source":variant.to_source,
                "preprocessing_ms":prep_ms,
            }
            if status == "SKIPPED":
                record = {**transform,"skip_reason":variant.transform.get("skip","Pixel-identical source raster"),
                          "page_status":"NOT_RUN","crop_status":"NOT_RUN","page_inference_calls":0,"crop_inference_calls":0,
                          "page_inference_ms":None,"crop_inference_ms":None,"cache_lookup_ms":None,"metrics":None}
                write_json(output/f"{name}.json",record)
                report["variants"].append(record)
                write_json(output/"results.json",report)
                continue
            worker.calls.clear()
            start = perf_counter()
            raw, hit = (page_cache.run(variant.image, scope=expected, identity=identity) if cache
                        else (worker.run(variant.image), None))
            lookup_ms = elapsed(start)
            page_calls = list(worker.calls)
            worker.calls.clear()
            tokens = project_ocr(raw[1], variant.to_source, original.size)
            eval_start = perf_counter()
            result = layout_evaluation(original, tokens, asset["document_type"], asset["image_id"], quality, worker,
                                       use_crops, reference)
            layout_crop_ms = elapsed(eval_start)
            crop_calls = list(worker.calls)
            crop_ms = sum(crop_calls)
            memory = psutil.Process().memory_info()
            record = {
                **transform, "applied": variant.applied, "original_color_without_text_transform": True,
                "page_detection_count": len(raw[0]), "page_word_count": len(tokens),
                "page_cache_hit":hit,"page_status":"CACHE_REPLAY" if hit else "INFERRED",
                "crop_status":"INFERRED" if crop_calls else "NO_CROPS" if use_crops else "NOT_RUN",
                "page_inference_calls":len(page_calls),"crop_inference_calls":len(crop_calls),
                "cache_lookup_ms":max(0, lookup_ms-sum(page_calls)) if cache else None,
                "page_inference_ms":sum(page_calls),"crop_inference_ms":crop_ms if use_crops else None,
                "layout_and_crop_ms":layout_crop_ms,"total_inference_ms":sum(page_calls)+crop_ms,
                "variant_wall_ms": elapsed(wall), "cpu_ms": (process_time() - cpu) * 1000,
                "rss_bytes": memory.rss, "process_peak_rss_bytes": getattr(memory, "peak_wset", None),
                "metrics": result["metrics"], "layout_parser": "layout-first" if result["layout"] else "legacy",
                "block_count": len((result["note"] or {}).get("cane_blocks", [])),
                "sticky_regions_detected": len((result["layout"] or {}).get("sticky_regions", [])),
                "crop_skip": (result["crop"] or {}).get("skip"), "crop_requested": use_crops,
            }
            write_json(output / f"{name}.json", {**record, **result, "raw_derived_words": raw[1],
                       "raw_derived_detections": raw[0], "page_tokens_original_normalized": [asdict(token) for token in tokens]})
            report["variants"].append(record)
            write_json(output / "results.json", report)
            print(f"{method}: {len(tokens)} page words, {lookup_ms:.0f} ms, crop {crop_ms:.0f} ms", flush=True)
        report["status"] = "PASS"
    finally:
        if digest(path.read_bytes()) != expected:
            raise ValueError("Source image changed during lab run")
    write_json(output / "results.json", report)
    return report


def main():
    cli = ArgumentParser(description=__doc__)
    source = cli.add_mutually_exclusive_group(required=True)
    source.add_argument("--control", type=Path, help="Synthetic or previously authorized retrospective descriptor")
    source.add_argument("--manifest", type=Path, help="Private PR-05B inventory")
    cli.add_argument("--asset-root", type=Path)
    cli.add_argument("--image-id")
    cli.add_argument("--reference", type=Path)
    cli.add_argument("--output", type=Path, required=True)
    cli.add_argument("--methods", nargs="+", choices=METHODS, default=METHODS)
    cli.add_argument("--exact-raster-cache", action="store_true")
    cli.add_argument("--page-only", action="store_true")
    args = cli.parse_args()
    if args.control:
        descriptor = private_path(args.control)
        asset = read(descriptor)
        if asset["data_scope"] not in ("synthetic_control", "retrospective_authorized"):
            cli.error("Control source must be synthetic or previously authorized retrospective")
        asset["path"] = descriptor.parent / asset["relative_path"]
        if not Path(asset["path"]).resolve().is_relative_to(descriptor.parent):
            cli.error("Control assets must remain within the control directory")
    else:
        if not args.asset_root or not args.image_id:
            cli.error("--manifest requires --asset-root and --image-id")
        _, assets = validate_inventory(read(private_path(args.manifest)), args.asset_root)
        asset = assets[args.image_id]
        if asset["split"] == "holdout":
            cli.error("The PR-05C experiment runner excludes holdout")
    reference = read(private_path(args.reference)) if args.reference else {}
    if reference and not args.control:
        reference = experiment_reference(reference, asset["image_id"])
        reference["row_regions"] = reference["rows"]
    benchmark(asset, args.output, reference, args.methods, use_crops=not args.page_only, cache=args.exact_raster_cache)


if __name__ == "__main__":
    main()

