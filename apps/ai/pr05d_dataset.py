"""Private PR-05D CLI for intake, blind review packets, validation and transform preparation."""
from argparse import ArgumentParser
from collections import Counter
from datetime import datetime
from hashlib import sha256
import json
from math import isfinite
from pathlib import Path
import sys

from pr05b_dataset import owner_approved, private_path, read
from pr05d_annotations import export_packet, plan_keys, review_assignment, reviewed_references, validate_assignments
from pr05d_intake import DatasetError, VERSION, inventory, required_id

COVERAGE_KEYS = ("production_documents", "receiving_documents", "production_revision_documents", "verified_grade_hasil_pairs")


class PrivateParser(ArgumentParser):
    def error(self, message):
        self.exit(2, "INVALID_COMMAND_ARGUMENTS\n")


def fingerprint(*values):
    return sha256(json.dumps(values, sort_keys=True, ensure_ascii=False, allow_nan=False,
                             separators=(",", ":")).encode()).hexdigest()


def coverage(documents, assets, pairs, aliases):
    holdout = [doc for doc in documents.values() if doc["split"] == "holdout"]
    production = [doc for doc in holdout if doc["document_type"] == "PRODUCTION_NOTE"]
    return dict(zip(COVERAGE_KEYS, (len(production),
        sum(doc["document_type"] == "TRUCK_ARRIVAL_NOTE" for doc in holdout),
        sum(len({entry["revision_id"] for entry in doc["submissions"]}) > 1 for doc in production),
        sum(item["pair_verified"] and assets[item["image_id"]]["split"] == "holdout" and item["image_id"] not in aliases
            for item in pairs)), strict=True))


def acceptance_complete(acceptance, snapshot, actual):
    required = acceptance["dataset_requirements"]
    thresholds = acceptance["field_thresholds"]
    required_id(acceptance.get("approval_reference"), "OWNER_APPROVAL_REFERENCE_REQUIRED")
    required_id(acceptance.get("risk_owner_id"), "OWNER_APPROVAL_REFERENCE_REQUIRED")
    if acceptance.get("dataset_fingerprint") != snapshot:
        raise DatasetError("OWNER_APPROVAL_SNAPSHOT_MISMATCH")
    if (set(required) != set(COVERAGE_KEYS)
            or not all(type(limit) is int and limit >= 0 for limit in required.values())
            or not {"grade", "hasil_kg", "grade_hasil_pair"} <= thresholds.keys()
            or not all(valid_criterion(criterion) for criterion in thresholds.values())
            or not all(valid_criterion(criterion) for criterion in acceptance["false_acceptance_policy"].values())):
        raise DatasetError("INVALID_OWNER_REQUIREMENTS")
    return all(actual[name] >= limit for name, limit in required.items())


def valid_criterion(value):
    if type(value) in (int, float):
        return isfinite(value)
    if isinstance(value, str):
        return bool(value.strip())
    return isinstance(value, dict) and bool(value) and all(valid_criterion(item) for item in value.values())


def gate(manifest, root, first=None, second=None, decisions=None, acceptance=None):
    base, assets, findings, aliases = inventory(manifest, root)
    expected, planned = plan_keys(manifest, assets)
    assignment = review_assignment(manifest) if assets else None
    labels = {key for key, image in assets.items() if image["split"] == "holdout"
              and image["document_type"] != "SUPPORTING_DOCUMENT"}
    annotations, pairs, disagreements = [], [], []
    if assignment is not None and (first is not None or second is not None):
        validate_assignments(assignment, first, second)
    if first is not None and second is not None:
        annotations, pairs, disagreements = reviewed_references(assets, expected, first, second, decisions)
    elif decisions is not None:
        raise DatasetError("BOTH_REVIEWS_REQUIRED_FOR_ADJUDICATION")
    actual = coverage(base["documents"], assets, pairs, aliases)
    snapshot = fingerprint(manifest, first, second, decisions)
    status = "BLOCKED_FIELD_DATA"
    if assets and any(item["status"] == "MANUAL_REVIEW" for item in findings):
        status = "PENDING_DUPLICATE_REVIEW"
    elif not labels:
        status = "BLOCKED_FIELD_DATA"
    elif not labels <= planned or first is None or second is None:
        status = "PENDING_INDEPENDENT_ANNOTATION"
    elif assignment is None:
        status = "PENDING_REVIEW_ASSIGNMENT"
    elif any(item["status"] == "PENDING_ADJUDICATION" for item in disagreements):
        status = "PENDING_ADJUDICATION"
    elif not owner_approved(acceptance):
        status = "PENDING_OWNER_APPROVAL"
    elif (any(datetime.fromisoformat(item["annotation_timestamp"]) > datetime.fromisoformat(acceptance["approved_at"])
              for bundle in (first, second, decisions) if bundle
              for item in bundle["annotations"])):
        raise DatasetError("OWNER_APPROVAL_PRECEDES_REVIEW")
    elif actual["production_documents"] == 0 or not acceptance_complete(acceptance, snapshot, actual):
        status = "DATASET_REQUIREMENTS_NOT_MET"
    else:
        status = "REFERENCES_FROZEN"
    return {
        "dataset_version": VERSION, "status": status, "dataset_fingerprint": snapshot,
        "approval_sha256": fingerprint(acceptance) if status == "REFERENCES_FROZEN" else None,
        "holdout_evaluation": "NOT_RUN", "scope_counts": dict(Counter(asset["split"] for asset in assets.values())),
        "holdout_coverage": actual, "duplicate_findings": findings,
        "related_receipts": base["receipt_to_production"],
        "documents": {key:{"type":doc["document_type"],"split_group_id":doc["split_group_id"],
            "split":doc["split"],"related_document_ids":[link["physical_document_id"] for link in doc.get("related_documents",[])],
            "submissions":[{field:sub.get(field) for field in ("submission_id","image_id","revision_id","parent_revision_id",
                                                              "revision_order","ingestion_timestamp")}
                           for sub in doc["submissions"]]} for key,doc in base["documents"].items()},
        "assets": {key:{
            **{field:asset[field] for field in ("asset_sha256","pixel_sha256","perceptual_dhash64",
                "split","physical_document_id","document_type","image_dimensions","anonymization_status",
                "ingestion_timestamp")},
            "source_file_sha256":asset["asset_sha256"], "permission_reference":asset["permission_ref"],
            "capture_condition":asset["conditions"], "image_encoding":asset["format"],
            "split_group_id":base["documents"][asset["physical_document_id"]]["split_group_id"],
        } for key,asset in assets.items()},
        "annotations": annotations, "grade_hasil_pairs": pairs, "adjudication_log": disagreements,
    }


def write_private(path, content):
    payload = json.dumps(content, indent=2, ensure_ascii=False, allow_nan=False) + "\n"
    with path.open("x", encoding="utf-8") as output:
        output.write(payload)


def execute(args):
    manifest_path = args.manifest
    manifest = read(manifest_path)
    if manifest["documents"]:
        private_path(manifest_path)
    root = private_path(args.asset_root)
    output = private_path(args.output)
    # Keep evidence immutable, including symlink/reparse targets.
    if output.is_relative_to(root) or root.is_relative_to(output):
        raise DatasetError("OUTPUT_MUST_BE_SEPARATE_FROM_SOURCES")
    if args.command == "validate":
        refs = [read(private_path(path)) if path else None
                for path in (args.review_a, args.review_b, args.adjudication, args.acceptance)]
        report = gate(manifest, root, *refs)
        write_private(output, report)
        return report["status"]

    _, assets, findings, _ = inventory(manifest, root)
    if any(item["status"] == "MANUAL_REVIEW" for item in findings):
        raise DatasetError("PENDING_DUPLICATE_REVIEW")
    if args.command == "packet":
        assignment = review_assignment(manifest)
        if assignment is None:
            raise DatasetError("REVIEW_ASSIGNMENT_REQUIRED")
        expected, _ = plan_keys(manifest, assets)
        if not expected:
            raise DatasetError("NO_ANNOTATION_PLAN")
        packet = export_packet(assets, expected, args.role, assignment[args.role], output)
        write_private(output/"review.json",packet["form"])
        write_private(output/"sources.json",packet["sources"])
        return "PACKET_READY"
    from pr05d_preprocess import prepare

    if args.image_id not in assets:
        raise DatasetError("UNKNOWN_IMAGE_ID")
    cache_dir = private_path(args.cache_dir) if args.cache_dir else None
    if cache_dir and (cache_dir.is_relative_to(root) or root.is_relative_to(cache_dir)):
        raise DatasetError("PREPROCESSING_CACHE_MUST_BE_SEPARATE")
    result = prepare(assets[args.image_id], output, workers=args.workers, memory_mib=args.memory_mib, cache_dir=cache_dir)
    return result["status"]


def main():
    parser = PrivateParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("validate","packet","prepare"):
        cmd = commands.add_parser(name)
        cmd.add_argument("manifest",type=Path)
        cmd.add_argument("output",type=Path)
        cmd.add_argument("--asset-root",type=Path,required=True)
    for option in ("review-a","review-b","adjudication","acceptance"):
        commands.choices["validate"].add_argument(f"--{option}",type=Path)
    commands.choices["packet"].add_argument("--role",choices=("A","B"),required=True)
    commands.choices["prepare"].add_argument("--image-id",required=True)
    commands.choices["prepare"].add_argument("--workers",type=int,default=2)
    commands.choices["prepare"].add_argument("--memory-mib",type=int,default=512)
    commands.choices["prepare"].add_argument("--cache-dir",type=Path)
    try:
        print(execute(parser.parse_args()))
    except DatasetError as error:
        print(str(error),file=sys.stderr)
        return 2
    except (OSError, ValueError, TypeError, KeyError, AttributeError, OverflowError):
        print("INVALID_PRIVATE_INPUT_OR_OUTPUT",file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
