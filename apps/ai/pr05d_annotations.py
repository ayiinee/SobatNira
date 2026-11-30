"""Source-only A/B review, evidence validation and auditable adjudication."""
from datetime import datetime

from pr05b_dataset import FIELDS, GEOMETRY_FIELDS, adjudicate, contains_center, expected_keys, index_review, valid_bbox
from pr05d_intake import DatasetError, VERSION, required_id, source_bytes, timestamp

SPACE = "ORIGINAL_IMAGE_NORMALIZED"
FIELDS_BY_TYPE = {
    **FIELDS,
    "PRODUCTION_NOTE": {
        "header": (*FIELDS["PRODUCTION_NOTE"]["header"], "header_information"),
        "block": (*FIELDS["PRODUCTION_NOTE"]["block"], "sticky_position"),
        "row": FIELDS["PRODUCTION_NOTE"]["row"],
    },
    "SUPPORTING_DOCUMENT": {"header": ()},
}
IDENTITY = ("claimed_block_id", "claimed_row_id")


def review_assignment(manifest):
    record = manifest.get("review_assignment")
    if not record:
        return None
    reviewer_a = required_id(record.get("reviewer_a_id"), "REVIEW_ASSIGNMENT_INVALID")
    reviewer_b = required_id(record.get("reviewer_b_id"), "REVIEW_ASSIGNMENT_INVALID")
    if reviewer_a == reviewer_b or record.get("separation_verified") is not True:
        raise DatasetError("REVIEW_ASSIGNMENT_INVALID")
    required_id(record.get("separation_check_ref"), "REVIEW_ASSIGNMENT_INVALID")
    timestamp(record.get("checked_at"), "REVIEW_ASSIGNMENT_INVALID")
    return {"A": reviewer_a, "B": reviewer_b, "checked_at": record["checked_at"]}


def validate_assignments(assignment, first, second):
    if assignment is None:
        raise DatasetError("REVIEW_ASSIGNMENT_REQUIRED")
    verified = datetime.fromisoformat(assignment["checked_at"])
    for role, bundle in (("A", first), ("B", second)):
        if bundle is None:
            continue
        if bundle.get("reviewer_id") != assignment[role]:
            raise DatasetError("REVIEW_ASSIGNMENT_MISMATCH")
        for record in bundle["annotations"]:
            timestamp(record.get("annotation_timestamp"), "ANNOTATION_TIMESTAMP_REQUIRED")
            if datetime.fromisoformat(record["annotation_timestamp"]) < verified:
                raise DatasetError("REVIEW_PRECEDES_SEPARATION_CHECK")


def plan_keys(manifest, assets):
    plan = manifest["annotation_plan"]
    if any(not item["blocks"] for item in plan
           if item["image_id"] in assets and assets[item["image_id"]]["document_type"] == "PRODUCTION_NOTE"):
        raise DatasetError("PRODUCTION_BLOCK_PLAN_REQUIRED")
    try:
        return expected_keys(plan, assets, fields_by_type=FIELDS_BY_TYPE)
    except ValueError:
        raise DatasetError("INVALID_ANNOTATION_PLAN") from None


def evidence_for(asset):
    return {"image_id": asset["image_id"], "source_sha256": asset["asset_sha256"]}


def validate_bundle(bundle, assets, role):
    if (bundle.get("dataset_version") != VERSION or bundle.get("role") != role
            or not all(bundle.get(k) is True for k in ("source_only", "blind_to_ocr"))):
        raise DatasetError("INVALID_REVIEW_ROLE")
    actor = required_id(bundle.get("reviewer_id"), "REVIEWER_ID_REQUIRED")
    for record in bundle["annotations"]:
        if record.get("annotator_id") != actor:
            raise DatasetError("REVIEWER_ID_CONFLICT")
        timestamp(record.get("annotation_timestamp"), "ANNOTATION_TIMESTAMP_REQUIRED")
        asset = assets.get(record.get("image_id"))
        if (asset is None or record.get("coordinate_space") != SPACE
                or record.get("evidence_reference") != evidence_for(asset)):
            raise DatasetError("INVALID_SOURCE_EVIDENCE")
        if record["source_bbox"] is not None and not valid_bbox(record["source_bbox"]):
            raise DatasetError("INVALID_SOURCE_BBOX")
        if record.get("field") == "sticky_position" and record.get("status") == "VERIFIED":
            required_id(record.get("normalized_value"), "INVALID_STICKY_POSITION")
        for key in IDENTITY:
            if key not in record:
                raise DatasetError("PHYSICAL_IDENTITY_REQUIRED")
            if record[key] is not None:
                required_id(record[key], "PHYSICAL_IDENTITY_REQUIRED")
        if record["status"] == "VERIFIED":
            scope = record["scope"]
            if (scope != "header" and not record["claimed_block_id"]) or (scope == "row" and not record["claimed_row_id"]):
                raise DatasetError("PHYSICAL_IDENTITY_REQUIRED")
        if role == "ADJUDICATOR":
            reason = record.get("adjudication_reason")
            if record.get("adjudicator_id") != actor or not isinstance(reason, str) or not reason.strip():
                raise DatasetError("ADJUDICATION_REASON_REQUIRED")
    try:
        return index_review(bundle, assets)
    except ValueError:
        raise DatasetError("INVALID_ANNOTATION") from None


def reviewed_references(assets, expected, first, second, adjudication):
    left = validate_bundle(first, assets, "A")
    right = validate_bundle(second, assets, "B")
    reviewers = {first["reviewer_id"], second["reviewer_id"]}
    if len(reviewers) != 2 or not all(item.get("blind_to_peer") is True for item in (first, second)):
        raise DatasetError("INDEPENDENT_REVIEW_REQUIRED")
    adjudication = adjudication or {"annotations": []}
    if set(left) != expected or set(right) != expected:
        raise DatasetError("INCOMPLETE_INDEPENDENT_ANNOTATION")
    decisions = {}
    if "role" in adjudication:
        decisions = validate_bundle(adjudication, assets, "ADJUDICATOR")
        if adjudication["reviewer_id"] in reviewers:
            raise DatasetError("INDEPENDENT_ADJUDICATOR_REQUIRED")
        for key in decisions.keys() & left.keys():
            decided_at = datetime.fromisoformat(decisions[key]["annotation_timestamp"])
            reviewed_at = max(datetime.fromisoformat(review[key]["annotation_timestamp"]) for review in (left, right))
            if decided_at < reviewed_at:
                raise DatasetError("ADJUDICATION_PRECEDES_REVIEW")
    elif adjudication["annotations"]:
        raise DatasetError("INVALID_REVIEW_ROLE")
    try:
        merged, pairs = adjudicate(assets, expected, first, second, adjudication, extra_identity=IDENTITY)
    except ValueError:
        raise DatasetError("INVALID_ADJUDICATION") from None
    annotations = []
    disagreements = []
    for key, answer in zip(left, merged, strict=True):
        image, scope, block, row, field = key
        resolution = answer["resolution"]
        if answer["status"] == "VERIFIED" and (answer["claimed_block_id"], answer["claimed_row_id"]) != (block, row):
            raise DatasetError("VERIFIED_PHYSICAL_IDENTITY_CONFLICT")
        entries = (left[key], right[key])
        if resolution != "AGREEMENT":
            dimensions = ("status","raw_transcription","normalized_value","source_bbox",*IDENTITY)
            disagreements.append({"image_id":image,"scope":scope,"block_id":block,"row_id":row,"field":field,
                "differences":[name for name in dimensions if entries[0][name] != entries[1][name]],
                "annotator_a":entries[0],"annotator_b":entries[1],"final":answer if key in decisions else None,
                "status":resolution})
        annotations.append(answer)
    by_key = {(item["image_id"],item["scope"],item["block_id"],item["row_id"],item["field"]): item for item in annotations}
    verified_regions = {}
    for item in annotations:
        if item["field"] == "row_boundary" and item["status"] == "VERIFIED":
            verified_regions.setdefault(item["image_id"], []).append(item)
    for pair in pairs:
        image, block, row = (pair[k] for k in ("image_id","block_id","row_id"))
        fields = [by_key[image,"row",block,row,kind] for kind in ("grade","hasil_kg")]
        if not all(item["status"] == "VERIFIED" for item in fields):
            continue
        for item in fields:
            whose = {region["row_id"] for region in verified_regions.get(image, [])
                     if contains_center(region["source_bbox"], item["source_bbox"])}
            if whose != {row}:
                raise DatasetError("GRADE_HASIL_ROW_EVIDENCE_CONFLICT")
    return annotations, pairs, disagreements


def export_packet(assets, expected, role, assigned_reviewer, output):
    """Write only approved source bytes and an empty form. Workspace ACLs are external."""
    output.mkdir(exist_ok=False)
    image_map = {}
    for index, asset in enumerate(assets.values(), 1):
        # Supporting documents are context only. Do not expose unnecessary assets.
        if not any(key[0] == asset["image_id"] for key in expected):
            continue
        source = source_bytes(asset["path"], asset["asset_sha256"])
        extension = ".jpg" if asset["format"] == "JPEG" else ".png"
        name = f"source-{index:04d}{extension}"
        (output/name).write_bytes(source)
        image_map[asset["image_id"]] = {"file":name, "source_sha256":asset["asset_sha256"],
                                         "type":asset["document_type"], "image_dimensions":asset["image_dimensions"]}
    form = {"dataset_version":VERSION,"role":role,"reviewer_id":assigned_reviewer,"source_only":False,
            "blind_to_peer":False,"blind_to_ocr":False,"annotations":[]}
    for image, scope, block, row, field in sorted(expected, key=lambda key: tuple(x or "" for x in key)):
        form["annotations"].append({"image_id":image,"source_sha256":assets[image]["asset_sha256"],
            "scope":scope,"block_id":block,"row_id":row,"field":field,"claimed_block_id":block,"claimed_row_id":row,
            "raw_transcription":None,"normalized_value":None,"status":"UNVERIFIED","source_bbox":None,
            "coordinate_space":SPACE,"annotator_id":assigned_reviewer,"annotation_timestamp":None,
            "evidence_reference":evidence_for(assets[image])})
    return {"sources":image_map,"form":form}
