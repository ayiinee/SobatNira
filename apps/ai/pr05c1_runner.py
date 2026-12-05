"""Run the native synthetic matrix and rescore captured page/crop output offline."""
from argparse import ArgumentParser
from pathlib import Path

import numpy as np
from PIL import Image

from ocr_image_quality import assess
from ocr_lab_images import bounds, point
from ocr_layout_first import detect
from ocr_parser import Token, extracted_fields
from ocr_service import decode_image
from pr05b_dataset import private_path, read
from pr05c_lab import benchmark, digest, native_reader, prediction_geometry, recipe, write_json
from pr05c_metrics import evidence_in, score_run
from pr05c1_fixtures import CONDITIONS, generate


def native_matrix(folder):
    fixtures = generate(folder / "fixtures")
    worker = native_reader()
    worker.cache_identity()
    for condition in CONDITIONS:
        asset = read(fixtures / f"{condition}.json")
        asset["path"] = fixtures / asset["path"]
        print(f"native: {condition}", flush=True)
        benchmark(asset, folder / "native" / condition, asset["reference"], ("rgb",),
                  use_crops=False, reader=worker)


def profile(folder, control):
    asset = read(private_path(control))
    if asset["data_scope"] not in ("synthetic_control", "SYNTHETIC"):
        raise ValueError("The performance probe requires a synthetic control")
    asset["path"] = control.resolve().parent / asset["relative_path"]
    worker = native_reader()
    warm = benchmark(asset,folder/"warm-up",{},("rgb","rgb"),use_crops=False,reader=worker)
    assert all(run["page_inference_calls"] == 1 for run in warm["variants"])
    for index in range(1,4):
        result = benchmark(asset,folder/f"repeat-{index}",{},("rgb","rgb"),reader=worker,cache=True)
        miss,hit = result["variants"]
        assert miss["page_inference_calls"] == 1 and hit["page_inference_calls"] == 0
        assert miss["crop_inference_calls"] > 0 and hit["crop_inference_calls"] > 0


def replay(asset, reference, folder):
    report = read(folder / "results.json")
    content = asset["path"].read_bytes()
    if digest(content) != report["source_sha256"] or report["source_sha256"] != asset["asset_sha256"]:
        raise ValueError("Replay source mismatch")
    if reference and (reference["image_id"], reference["source_sha256"]) != (asset["image_id"], asset["asset_sha256"]):
        raise ValueError("Replay reference mismatch")
    original = decode_image(content, {"PNG":"image/png","JPEG":"image/jpeg"}[asset["format"]])
    if digest(original.tobytes()) != report["layout_color_raster_sha256"]:
        raise ValueError("Replay decoded raster mismatch")
    quality = assess(original)
    output = []
    for arm in report["variants"]:
        name = Path(arm["derived_file"])
        path = folder/name
        variant = recipe(original, arm["method"], quality)
        if digest(path.read_bytes()) != arm["derived_sha256"]:
            raise ValueError("Derived checksum mismatch")
        with Image.open(path) as derived:
            if derived.convert("RGB").tobytes() != variant.image.tobytes() or derived.size != variant.image.size:
                raise ValueError("Recipe did not reproduce the stored raster")
        if not np.allclose(variant.to_source, arm["derived_to_source"], rtol=0, atol=1e-10):
            raise ValueError("Derived inverse mismatch")
        geometry = np.asarray(arm["derived_to_source"])
        forward = arm["source_to_derived"]
        x, y = original.size
        samples = [(0,0),(x,0),(x,y),(0,y),(.5*x,.5*y)]
        errors = [np.linalg.norm(np.asarray(point(geometry,*point(forward,*p)))-p) for p in samples]
        recorded = read(folder / name.with_suffix(".json"))
        transform_status = ("CONTROL" if arm["method"] == "rgb" else "APPLIED" if variant.applied and
            (variant.image.tobytes() != original.tobytes() or variant.image.size != original.size
             or not np.allclose(variant.to_source,np.eye(3))) else "SKIPPED")
        tokens = [Token(item["text"],item["confidence"],tuple(item["bbox"])) for item in
                  recorded.get("page_tokens_original_normalized",[])]
        layout = detect(original,tokens) if recorded.get("layout_parser") == "layout-first" else None
        note = recorded.get("note")
        predicted = prediction_geometry(original,note,layout)
        evidence = [item for _,field in extracted_fields(note) for item in field["evidence"]]
        if not all(evidence_in(e,(0,0,1,1),asset["image_id"]) for e in evidence):
            raise ValueError("Evidence asset or source coordinates mismatch")
        crop_projected = 0
        for stage in (recorded.get("crop") or {}).get("stages",[]):
            for item in stage.get("raw_atlas_ocr",[]):
                if item["cell"] is None:
                    continue
                projected = [point(layout.frame.to_source,*p) for p in item["local_polygon"]]
                if not np.allclose(projected,item["source_polygon"],rtol=0,atol=1e-7) or not np.allclose(
                        bounds(projected,original.size),item["source_bbox"],rtol=0,atol=1e-7):
                    raise ValueError("Crop source projection mismatch")
                crop_projected += 1
        cache_hit = arm.get("page_cache_hit")
        page_status = ("NOT_RUN" if "note" not in recorded else "CACHE_REPLAY" if cache_hit else "INFERRED")
        out = {"method":arm["method"],"derived_file":name.name,"derived_sha256":arm["derived_sha256"],
               "derived_raster_sha256":digest(variant.image.tobytes()),"transform_status":transform_status,
               "parameters":arm["parameters"],"page_status":page_status,
               "source_roundtrip_max_px":max(map(float,errors)),"evidence_count":len(evidence),
               "crop_projected":crop_projected,"row_count":len(predicted["rows"]),
               "block_count":len(predicted["blocks"]),"sticky_candidates":len(predicted["stickies"]),
               "metrics":score_run(reference,tokens,predicted,asset["image_id"]) if page_status != "NOT_RUN" else None}
        output.append(out)
    if digest(asset["path"].read_bytes()) != asset["asset_sha256"]:
        raise ValueError("Replay changed a source asset")
    return {"image_id":asset["image_id"],"physical_document_id":asset["physical_document_id"],
            "source_sha256":asset["asset_sha256"],"engine_identity":report["engine_identity"],"variants":output}


def rescore(matrix, archive, profile_folder, path):
    runs = {"synthetic":{},"archive":{},"profile_geometry":{}}
    for condition in CONDITIONS:
        asset = read(matrix/"fixtures"/f"{condition}.json")
        asset["path"] = matrix/"fixtures"/asset["path"]
        reference = asset["reference"]
        reference["row_regions"] = reference["rows"]
        runs["synthetic"][condition] = replay(asset,reference,matrix/"native"/condition)
    for kind in ("synthetic-grid","retrospective-01","synthetic-perspective","synthetic-crop"):
        controls = archive/"controls"
        asset = read(controls/f"{'synthetic-masked' if kind == 'synthetic-crop' else kind}-control.json")
        asset["path"] = controls/asset["relative_path"]
        reference_path = controls/f"{kind}-reference.json"
        reference = read(reference_path) if reference_path.exists() else {}
        runs["archive"][kind] = replay(asset,reference,archive/kind)
    asset = read(archive/"controls/synthetic-masked-control.json")
    asset["path"] = archive/"controls"/asset["relative_path"]
    for folder in profile_folder.glob("repeat-*"):
        runs["profile_geometry"][folder.name] = replay(asset,{},folder)
    runs["native_crop_archive"] = check_crop_archive(archive.parent)
    write_json(path,runs)


def check_crop_archive(parent):
    relative = "pr03f-private/native/fixed-reuse/capture.json"
    checkpoints = (parent/"pr03g-private/baseline-inputs-sha256.txt").read_text(encoding="utf-8-sig").splitlines()
    expected = next(line.split()[0].lower() for line in checkpoints if line.split(maxsplit=1)[-1] == relative)
    capture_path = parent/relative
    if digest(capture_path.read_bytes()) != expected:
        raise ValueError("Native crop checkpoint mismatch")
    capture = read(capture_path)
    spec = read(parent/"pr03b-private/annotation.json")
    if digest((parent/"pr03b-private"/spec["image"]).read_bytes()) != spec["sha256"]:
        raise ValueError("Historic crop source mismatch")
    inverse = capture["layout"]["to_source"]
    count = 0
    for stage in capture["stages"]:
        for item in stage["raw_atlas_ocr"]:
            if item["cell"] is None:
                continue
            mapped = [point(inverse,*p) for p in item["local_polygon"]]
            if not np.allclose(mapped,item["source_polygon"],rtol=0,atol=1e-7) or not np.allclose(
                    bounds(mapped,spec["size"]),item["source_bbox"],rtol=0,atol=1e-7):
                raise ValueError("Historic crop coordinate mismatch")
            count += 1
    if count == 0:
        raise ValueError("No mapped evidence in historic crop capture")
    return {"status":"PASS","capture_sha256":expected,"mapped_polygons_verified":count}


def main():
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("output", type=Path)
    cli.add_argument("--profile-control", type=Path)
    cli.add_argument("--rescore-archive", type=Path)
    cli.add_argument("--profile-folder", type=Path)
    args = cli.parse_args()
    folder = private_path(args.output)
    if args.rescore_archive:
        if not args.profile_folder:
            cli.error("--rescore-archive requires --profile-folder")
        rescore(folder,private_path(args.rescore_archive),private_path(args.profile_folder),folder/"rescored.json")
    elif args.profile_control:
        profile(folder,args.profile_control)
    else:
        native_matrix(folder)


if __name__ == "__main__":
    main()

