"""Validate and freeze private dataset references, adapted from PR-05 freeze-dataset.py."""
from argparse import ArgumentParser
from collections import Counter
from datetime import datetime
from hashlib import sha256
import json
from math import isfinite
from pathlib import Path
import re

FIELDS = {
    "TRUCK_ARRIVAL_NOTE": {"header": ("arrival_date", "supplier_name", "vehicle_number", "cane_type", "net_weight_kg")},
    "PRODUCTION_NOTE": {"header": ("production_date", "shift"),
                        "block": ("cane_label", "sticky_boundary", "sticky_color"),
                        "row": ("row_boundary", "pan_number", "brix", "isi_kg", "gamping", "jam_turun", "grade", "hasil_kg")},
}
GEOMETRY_FIELDS = {"row_boundary", "sticky_boundary"}
STATUSES = {"VERIFIED", "UNVERIFIED", "AMBIGUOUS", "ABSENT"}
SPLITS = {"train", "development", "holdout"}
ACCEPTANCE_KEYS = ("risk_owner_id", "approved_at", "dataset_requirements", "field_thresholds", "false_acceptance_policy")


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def digest(path):
    with path.open("rb") as source:
        return sha256(source.read()).hexdigest()


def private_path(path):
    resolved = Path(path).resolve()
    if any((parent / ".git").exists() for parent in (resolved, *resolved.parents)):
        raise ValueError("Keep private datasets, assets and results outside Git")
    return resolved


def require_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}", value):
        raise ValueError("Use an opaque pseudonymous identifier")
    return value


def add_unique(mapping, identifier, value):
    if require_id(identifier) in mapping:
        raise ValueError(f"Duplicate ID: {identifier}")
    mapping[identifier] = value


def validate_inventory(manifest, root, *, inspect_field_asset=None):
    if manifest.get("dataset_version") == "pr05d-v1" and inspect_field_asset is None:
        raise ValueError("Use the PR-05D gate for this dataset version")
    root = private_path(root)
    documents, assets, hashes, submissions = {}, {}, {}, {}
    for document in manifest["documents"]:
        doc_id, doc_type, split = (document[key] for key in ("physical_document_id", "document_type", "split"))
        supported = doc_type in FIELDS or (inspect_field_asset is not None and doc_type == "SUPPORTING_DOCUMENT")
        if not supported or split not in SPLITS or document.get("data_scope") != "prospective_authorized_real":
            raise ValueError("Prospective inventory requires an authorized source type and split")
        add_unique(documents, doc_id, document)
        if not document["images"] or not document["submissions"]:
            raise ValueError("A physical document needs at least one image and submission")
        image_ids, used_images, revisions = set(), set(), {}
        for image in document["images"]:
            identifier = image["image_id"]
            rel = Path(image["relative_path"])
            path = private_path(root / rel)
            if rel.is_absolute() or not path.is_relative_to(root) or not path.is_file():
                raise ValueError("Image path must stay within the private asset directory")
            asset_sha = image["asset_sha256"]
            if ((inspect_field_asset is None and digest(path) != asset_sha) or image["format"] not in {"JPEG", "PNG"}
                    or not all(image.get(x) for x in ("permission_ref", "anonymization_review", "conditions"))):
                raise ValueError("Asset hash, format, conditions or authorization invalid")
            if inspect_field_asset is None and hashes.setdefault(asset_sha, doc_id) != doc_id:
                raise ValueError("An exact duplicate cannot represent another physical document")
            extra = inspect_field_asset(image, path) if inspect_field_asset is not None else {}
            add_unique(assets, identifier, {**image, **extra, "path": path, "physical_document_id": doc_id,
                "document_type": doc_type, "split": split, "data_scope": document["data_scope"]})
            image_ids.add(identifier)
        for submission in document["submissions"]:
            add_unique(submissions, submission["submission_id"], submission)
            image_id = submission["image_id"]
            if image_id not in image_ids:
                raise ValueError("Submission points outside its physical document")
            used_images.add(image_id)
            rev = require_id(submission["revision_id"])
            order, parent = submission["revision_order"], submission.get("parent_revision_id")
            if type(order) is not int or order < 1:
                raise ValueError("Revision order must be a positive integer")
            digest_key = "pixel_sha256" if inspect_field_asset is not None else "asset_sha256"
            signature = (order, parent, assets[image_id][digest_key])
            if revisions.setdefault(rev, signature) != signature:
                raise ValueError("Submission disagrees with its revision")
        if image_ids != used_images:
            raise ValueError("Inventory contains an image without a submission")
        orders = sorted(order for order, _, _ in revisions.values())
        if orders != list(range(1, len(revisions) + 1)):
            raise ValueError("Missing or duplicate revision order")
        for order, parent, _ in revisions.values():
            if (order == 1 and parent is not None) or (order > 1 and
                    (parent not in revisions or revisions[parent][0] != order - 1)):
                raise ValueError("Parent revision must stay in the same physical document")
    related_productions = {doc_id: [] for doc_id, doc in documents.items() if doc["document_type"] == "TRUCK_ARRIVAL_NOTE"}
    for doc_id, document in documents.items():
        seen = set()
        for relation in document.get("related_receipts", []):
            receipt_id = require_id(relation["physical_document_id"])
            if (document["document_type"] != "PRODUCTION_NOTE" or receipt_id not in related_productions
                    or receipt_id in seen or not relation.get("association_review_ref")):
                raise ValueError("Invalid related receipt or missing private association review")
            if documents[receipt_id]["split"] != document["split"]:
                raise ValueError("Related production and receipt must remain in the same split")
            seen.add(receipt_id)
            related_productions[receipt_id].append(doc_id)
    return {"documents": documents, "receipt_to_production": related_productions}, assets


def expected_keys(plan, assets, *, fields_by_type=FIELDS):
    result, planned = set(), set()
    for item in plan:
        image_id = item["image_id"]
        if image_id in planned or image_id not in assets:
            raise ValueError("Annotation plan must refer to one known image")
        planned.add(image_id)
        fields = fields_by_type[assets[image_id]["document_type"]]
        blocks = item["blocks"]
        if not isinstance(blocks, dict) or ("block" not in fields and blocks):
            raise ValueError("Unexpected block plan for this document type")
        result.update((image_id, "header", None, None, name) for name in fields["header"])
        seen_rows = set()
        for block, rows in blocks.items():
            require_id(block)
            if not isinstance(rows, list) or not rows:
                raise ValueError("A physical block needs distinct row identifiers")
            result.update((image_id, "block", block, None, name) for name in fields["block"])
            for row in rows:
                if require_id(row) in seen_rows:
                    raise ValueError("A physical row cannot belong to two blocks")
                seen_rows.add(row)
                result.update((image_id, "row", block, row, name) for name in fields["row"])
    return result, planned


def valid_bbox(box):
    if not isinstance(box, list) or len(box) != 4 or not all(type(v) in (int, float) and isfinite(v) for v in box):
        return False
    x, y, w, h = box
    return 0 <= x < 1 and 0 <= y < 1 and w > 0 and h > 0 and x + w <= 1 + 1e-9 and y + h <= 1 + 1e-9


def index_review(bundle, assets):
    entries = {}
    for record in bundle["annotations"]:
        image_id, scope, block, row, field = (record.get(k) for k in ("image_id", "scope", "block_id", "row_id", "field"))
        key = (image_id, scope, block, row, field)
        status, box = record["status"], record["source_bbox"]
        if (image_id not in assets or record["source_sha256"] != assets[image_id]["asset_sha256"]
                or status not in STATUSES or (box is not None and not valid_bbox(box))):
            raise ValueError("Invalid or unbound source evidence")
        raw, value = record["raw_transcription"], record["normalized_value"]
        if status == "VERIFIED":
            if box is None or (field not in GEOMETRY_FIELDS and (not isinstance(raw, str) or not raw.strip() or value is None)):
                raise ValueError("Verified annotations need source evidence and text for readable fields")
            if field in GEOMETRY_FIELDS and (raw is not None or value is not None):
                raise ValueError("Geometry field must carry only a source bounding box")
            if field == "grade" and (not isinstance(value, str) or not re.fullmatch(r"\S+", value)):
                raise ValueError("A batch must have one normalized grade")
            if field in {"hasil_kg", "net_weight_kg"} and (type(value) not in (int, float) or not isfinite(value)):
                raise ValueError("Verified weight must be a finite number")
        elif value is not None:
            raise ValueError("Uncertain readings cannot carry a ground-truth value")
        if key in entries:
            raise ValueError("Duplicate physical field annotation")
        entries[key] = record
    return entries


def contains_center(region, box):
    x, y, w, h = box
    left, top, width, height = region
    return left <= x + w / 2 <= left + width and top <= y + h / 2 <= top + height


def adjudicate(assets, expected, first, second, decisions, *, extra_identity=()):
    ids = [require_id(bundle["reviewer_id"]) for bundle in (first, second)]
    if ids[0] == ids[1] or not all(bundle.get(key) is True for key in ("source_only", "blind_to_peer", "blind_to_ocr")
                                   for bundle in (first, second)):
        raise ValueError("Two blind independent source-only reviews are required")
    left, right = index_review(first, assets), index_review(second, assets)
    if set(left) != expected or set(right) != expected:
        raise ValueError("Both reviews must cover the complete physical annotation plan")
    explicit = index_review(decisions, assets)
    if not set(explicit) <= expected:
        raise ValueError("Adjudication must refer to a reviewed field")
    result = {}
    identity = ("status", "raw_transcription", "normalized_value", "source_bbox", *extra_identity)
    for key, a in left.items():
        b = right[key]
        if all(a[item] == b[item] for item in identity):
            if key in explicit:
                raise ValueError("Adjudication entries must correspond to a disagreement")
            answer = {**a, "resolution": "AGREEMENT"}
        elif key in explicit:
            selected = explicit[key]
            if require_id(selected.get("adjudicator_id")) in ids or not selected.get("adjudication_reason"):
                raise ValueError("Disagreement needs a separate adjudicator and a reason")
            answer = {**selected, "resolution": "ADJUDICATED"}
        else:
            answer = {**a, "status": "AMBIGUOUS", "raw_transcription": None, "normalized_value": None,
                      "source_bbox": None, **dict.fromkeys(extra_identity), "resolution": "PENDING_ADJUDICATION"}
        result[key] = answer
    pairs = []
    for (image, scope, block, row, field), grade in result.items():
        if scope != "row" or field != "grade":
            continue
        hasil = result[image, scope, block, row, "hasil_kg"]
        boundary = result[image, scope, block, row, "row_boundary"]
        verified = all(item["status"] == "VERIFIED" for item in (grade, hasil, boundary))
        if verified:
            verified = all(contains_center(boundary["source_bbox"], item["source_bbox"]) for item in (grade, hasil))
        pairs.append({"image_id": image, "block_id": block, "row_id": row, "pair_verified": verified})
    return list(result.values()), pairs


def experiment_reference(report, image_id):
    image = report["assets"][image_id]
    if image["split"] == "holdout":
        raise ValueError("Holdout references are excluded from lab experiments")
    annotations = [row for row in report["annotations"] if row["image_id"] == image_id and row["status"] == "VERIFIED"]
    return {"image_id": image_id, "source_sha256": image["asset_sha256"],
            "rows": [row for row in annotations if row["field"] == "row_boundary"],
            "fields": [row for row in annotations if row["scope"] in {"header", "row"} and row["field"] not in GEOMETRY_FIELDS],
            "grade_hasil_pairs": [row for row in report["grade_hasil_pairs"] if row["image_id"] == image_id]}


def owner_approved(acceptance):
    if not acceptance or not all(acceptance.get(key) for key in ACCEPTANCE_KEYS):
        return False
    try:
        require_id(acceptance["risk_owner_id"])
        approved_at = datetime.fromisoformat(acceptance["approved_at"])
    except (TypeError, ValueError):
        return False
    return (approved_at.utcoffset() is not None
            and all(isinstance(acceptance[key], dict) for key in
                    ("dataset_requirements", "field_thresholds", "false_acceptance_policy")))


def freeze(manifest, root, first=None, second=None, decisions=None, acceptance=None):
    inventory, assets = validate_inventory(manifest, root)
    keys, planned = expected_keys(manifest["annotation_plan"], assets)
    holdout = {name for name, value in assets.items() if value["split"] == "holdout"}
    result = {"status": "BLOCKED_FIELD_DATA", "holdout_images": sorted(holdout),
              "assets": {name: {k: asset[k] for k in ("asset_sha256", "split", "physical_document_id", "document_type")}
                         for name, asset in assets.items()},
              "split_counts": dict(Counter(asset["split"] for asset in assets.values())),
              "receipt_to_production": inventory["receipt_to_production"],
              "annotations": [], "grade_hasil_pairs": []}
    if first is not None and second is not None:
        result["annotations"], result["grade_hasil_pairs"] = adjudicate(assets, keys, first, second, decisions or {"annotations": []})
    if holdout:
        if not holdout <= planned or first is None or second is None:
            result["status"] = "PENDING_INDEPENDENT_ANNOTATION"
        elif owner_approved(acceptance):
            result["status"] = "REFERENCES_FROZEN"
        else:
            result["status"] = "PENDING_OWNER_THRESHOLDS"
    return result


def main():
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("manifest", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--asset-root", type=Path, required=True)
    for option in ("review-a", "review-b", "adjudication", "acceptance"):
        cli.add_argument("--" + option, type=Path)
    args = cli.parse_args()
    paths = {"manifest": args.manifest, "review_a": args.review_a, "review_b": args.review_b,
             "adjudication": args.adjudication, "acceptance": args.acceptance}
    for name in ("review_a", "review_b", "adjudication"):
        if paths[name]:
            paths[name] = private_path(paths[name])
    target = private_path(args.output)
    if target in {p.resolve() for p in paths.values() if p}:
        raise ValueError("Freeze output must be distinct from every input")
    inputs = {role: path.read_bytes() for role, path in paths.items() if path}
    decoded = {role: json.loads(blob) for role, blob in inputs.items()}
    if decoded["manifest"]["documents"]:
        private_path(paths["manifest"])
    if owner_approved(decoded.get("acceptance")):
        private_path(paths["acceptance"])
    report = freeze(decoded["manifest"], args.asset_root, decoded.get("review_a"), decoded.get("review_b"),
                    decoded.get("adjudication"), decoded.get("acceptance"))
    report["input_hashes"] = {role: sha256(blob).hexdigest() for role, blob in inputs.items()}
    payload = json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
    try:
        with target.open("x", encoding="utf-8") as output:
            output.write(payload)
    except FileExistsError:
        if read(target) != report:
            raise ValueError("Create a new version for changes to the reference report") from None
    print(report["status"])


if __name__ == "__main__":
    main()

