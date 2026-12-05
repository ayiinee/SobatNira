"""Bridge human evidence and saved PR-05C lab attempts into the PR-05C1 evaluator."""
from hashlib import file_digest
from io import BytesIO
import json

from pr05b_dataset import GEOMETRY_FIELDS, private_path, valid_bbox
from pr05c_metrics import detection_counts, evidence_in, rate, score_run
from ocr_parser import Token
from pr05d2_store import METHODOLOGY, require, view_scope

MAX_CAPTURE_BYTES = 25 * 1024 * 1024


def human_reference(rows):
    verified = [row for row in rows if row["status"] == "VERIFIED"]
    boundaries = [row for row in verified if row["field"] == "row_boundary"]
    blocks = []
    for block in {row["block_id"] for row in boundaries}:
        reference_rows = [row for row in rows if row["block_id"] == block and row["field"] == "row_boundary"]
        if all(row["status"] == "VERIFIED" for row in reference_rows):
            boxes = [row["source_bbox"] for row in reference_rows]
            x, y = min(b[0] for b in boxes), min(b[1] for b in boxes)
            right, bottom = max(b[0] + b[2] for b in boxes), max(b[1] + b[3] for b in boxes)
            blocks.append({"block_id":block,"source_bbox":[x,y,right-x,bottom-y]})
    colors = {row["block_id"]:row["normalized_value"] for row in verified if row["field"] == "sticky_color"}
    notes = [row for row in verified if row["field"] == "sticky_boundary"]
    return {"fields":[row for row in verified if row["scope"] in {"header","row"} and row["field"] not in GEOMETRY_FIELDS],
            "row_regions":boundaries or None,"blocks":blocks or None,
            "sticky_notes":notes if annotated(rows,"sticky_boundary") else None,
            "color_regions":[{**row,"color":str(colors[row["block_id"]]).upper()}
                             for row in notes if row["block_id"] in colors] or None}


def annotated(rows, field):
    expected = [row for row in rows if row["field"] == field]
    return bool(expected) and all(row["status"] in {"VERIFIED","ABSENT"} for row in expected)


def capture_json(path):
    with path.open("rb") as file:
        data = file.read(MAX_CAPTURE_BYTES + 1)
    require(len(data) <= MAX_CAPTURE_BYTES,"CAPTURE_TOO_LARGE")
    return json.loads(data)


def comparison_capture(research, image, rows=None, method="rgb"):
    from PIL import Image
    from pr05c_lab import METHODS, prediction_geometry
    from ocr_layout_first import detect

    asset = research.asset(image)
    require(method in METHODS,"UNKNOWN_RECIPE")
    original = research.source(image)
    folder = private_path(research.capture_root / image)
    require(folder.is_relative_to(research.capture_root),"INVALID_CAPTURE_PATH")
    report_path = folder / "results.json"
    if not report_path.is_file():
        return {"status":"NOT_EVALUABLE","reason":"OCR_CAPTURE_MISSING"}
    report_path = private_path(report_path)
    require(report_path.is_relative_to(folder),"INVALID_CAPTURE_PATH")
    report = capture_json(report_path)
    require(report["status"] == "PASS" and report["image_id"] == image and
            report["source_sha256"] == asset["asset_sha256"] and report["source_size"] == asset["image_dimensions"] and
            report["physical_document_id"] == asset["physical_document_id"],"CAPTURE_SOURCE_MISMATCH")
    variants = [v for v in report["variants"] if v.get("page_status") != "NOT_RUN" and v.get("method") in METHODS]
    require(any(v["method"] == method for v in variants),"CAPTURE_VARIANT_MISSING")
    capture_path = private_path(folder / f"{method}.json")
    require(capture_path.is_relative_to(folder),"INVALID_CAPTURE_PATH")
    capture = capture_json(capture_path)
    require(capture.get("derived_sha256") in {v.get("derived_sha256") for v in variants if v["method"] == method},
            "CAPTURE_VARIANT_MISMATCH")
    raster = private_path(folder / f"{method}.png")
    require(raster.is_relative_to(folder), "INVALID_CAPTURE_PATH")
    with raster.open("rb") as file:
        require(file_digest(file,"sha256").hexdigest() == capture["derived_sha256"],"CAPTURE_VARIANT_MISMATCH")
    tokens = []
    for token in capture["page_tokens_original_normalized"]:
        require(valid_bbox(token["bbox"]) and isinstance(token["text"],str) and
                type(token["confidence"]) in (int,float) and 0 <= token["confidence"] <= 1,"INVALID_CAPTURE_TOKEN")
        tokens.append(Token(token["text"],token["confidence"],tuple(token["bbox"])))
    predicted = capture.get("predictions")
    if predicted is None:
        with Image.open(BytesIO(original)) as photo:
            rgb = photo.convert("RGB")
            layout = detect(rgb,tokens) if capture.get("layout_parser") == "layout-first" else None
            predicted = prediction_geometry(rgb,capture.get("note"),layout)
    for bucket in [predicted["header"], *(row["fields"] for row in predicted["rows"])]:
        for field in bucket.values():
            require(all(evidence_in(e,(0,0,1,1),image) for e in field.get("evidence",[])), "CAPTURE_EVIDENCE_MISMATCH")
    research.source(image)
    metrics = metric_summary(rows,tokens,predicted,image) if rows is not None else None
    return {"status":"AVAILABLE","dataset_scope":view_scope(asset),"capture_origin":asset["data_scope"],
            "methodology":METHODOLOGY,
            "image_id":image,"source_sha256":asset["asset_sha256"],"method":method,
            "variants":list(dict.fromkeys(v["method"] for v in variants)),
            "raw":capture["page_tokens_original_normalized"],"structured":predicted,"metrics":metrics,
            "reference_status":"FINAL" if rows is not None else "PENDING_FINAL_REVIEW"}


def metric_summary(rows, tokens, predicted, image_id):
    report = score_run(human_reference(rows),tokens,predicted,image_id)
    # A partial annotation plan supports field scoring on marked rows, not
    # false positives against unverified areas of the rest of the page.
    if not annotated(rows,"row_boundary"):
        for field in ("row_detection","block_detection","row_to_block_association","row_pair_membership"):
            report[field] = {"status":"NOT_EVALUABLE","reason":"INCOMPLETE_GEOMETRY_REFERENCE"}
    if not annotated(rows,"sticky_boundary") or not annotated(rows,"sticky_color"):
        for field in ("color_region_detection","color_classification","color_classification_end_to_end"):
            report[field] = {"status":"NOT_EVALUABLE","reason":"INCOMPLETE_COLOR_REFERENCE"}
    for stats in report["fields"].values():
        count = stats["reference"]
        if count:
            reads, correct = stats["reads"],stats["correct"]
            stats.update(detection_counts(correct,reads-correct,count-correct))
            stats.update(false_acceptance=rate(reads-correct,reads),false_acceptance_count=reads-correct,
                         abstention=rate(count-reads,count),abstention_count=count-reads)
    report["field_scope"] = "VERIFIED_REFERENCE_SLOTS_ONLY"
    report["not_evaluable_fields"] = sum(row["status"] != "VERIFIED" for row in rows)
    return report
