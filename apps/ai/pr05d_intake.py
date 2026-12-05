"""PR-05D inventory checks using the PR-05B identity and revision model."""
from datetime import datetime
from hashlib import sha256
from itertools import combinations
from io import BytesIO
import struct

from PIL import Image

from ocr_service import MAX_BYTES, decode_image
from pr05b_dataset import require_id, validate_inventory

VERSION = "pr05d-v1"
MIMES = {"PNG": "image/png", "JPEG": "image/jpeg"}
REVIEW_DISTANCE = 6
CONDITIONS = {"lighting", "perspective", "color", "compression", "crop", "handwriting"}


class DatasetError(ValueError):
    """Stable error codes for privacy-safe reporting."""


def timestamp(value, code):
    try:
        if datetime.fromisoformat(value).utcoffset() is not None:
            return
    except (TypeError, ValueError):
        pass
    raise DatasetError(code)


def required_id(value, code):
    try:
        return require_id(value)
    except ValueError:
        raise DatasetError(code) from None


def source_bytes(path, expected_sha):
    with path.open("rb") as source:
        content = source.read(MAX_BYTES + 1)
    if len(content) > MAX_BYTES:
        raise DatasetError("IMAGE_TOO_LARGE")
    if sha256(content).hexdigest() != expected_sha:
        raise DatasetError("SOURCE_SHA256_MISMATCH")
    return content


def encoded_image(path, expected_sha, encoding):
    content = source_bytes(path, expected_sha)
    try:
        image = decode_image(content, MIMES[encoding])
        with Image.open(BytesIO(content)) as encoded:
            if any(key in encoded.info for key in ("exif", "xmp", "iptc", "photoshop", "comment", "XML:com.adobe.xmp")) or getattr(encoded, "text", {}):
                raise DatasetError("IMAGE_EMBEDDED_METADATA")
        return image
    except DatasetError:
        raise
    except (KeyError, ValueError, OSError):
        raise DatasetError("INVALID_IMAGE_ENCODING") from None


def image_hashes(image):
    pixels = sha256(struct.pack(">II", *image.size) + image.tobytes()).hexdigest()
    gray = image.convert("L").resize((9, 8), Image.Resampling.LANCZOS)
    values = gray.tobytes()
    perceptual = 0
    for row in range(8):
        for column in range(8):
            i = row * 9 + column
            perceptual = (perceptual << 1) | int(values[i] > values[i + 1])
    return pixels, f"{perceptual:016x}"


def inspect_asset(image, path):
    if image.get("permission_status") != "AUTHORIZED_LOCAL_RESEARCH":
        raise DatasetError("PHOTO_NOT_AUTHORIZED")
    required_id(image.get("permission_ref"), "PERMISSION_REFERENCE_REQUIRED")
    required_id(image.get("anonymization_review"), "ANONYMIZATION_REVIEW_REQUIRED")
    if image.get("anonymization_status") != "VERIFIED_ANONYMIZED":
        raise DatasetError("ANONYMIZATION_NOT_VERIFIED")
    timestamp(image.get("ingestion_timestamp"), "INGESTION_TIMESTAMP_REQUIRED")
    conditions = image.get("conditions")
    if not isinstance(conditions, dict) or set(conditions) != CONDITIONS:
        raise DatasetError("CAPTURE_CONDITIONS_REQUIRED")
    for value in conditions.values():
        required_id(value, "CAPTURE_CONDITIONS_REQUIRED")
    source = encoded_image(path, image["asset_sha256"], image["format"])
    if image.get("image_dimensions") != list(source.size):
        raise DatasetError("IMAGE_DIMENSIONS_MISMATCH")
    exact, perceptual = image_hashes(source)
    return {"pixel_sha256": exact, "perceptual_dhash64": perceptual}


def duplicate_review(documents, assets, reviews):
    submissions = {}
    for doc in documents.values():
        for item in doc["submissions"]:
            submissions.setdefault(item["image_id"], set()).add(item["revision_id"])

    confirmed = {}
    for review in reviews:
        pair = tuple(sorted(review["image_ids"]))
        if (len(pair) != 2 or len(set(pair)) != 2 or not all(image_id in assets for image_id in pair)
                or pair in confirmed or review.get("decision") != "DISTINCT_PHYSICAL_DOCUMENTS"):
            raise DatasetError("INVALID_SIMILARITY_REVIEW")
        required_id(review.get("reviewer_id"), "SIMILARITY_REVIEWER_REQUIRED")
        required_id(review.get("review_reference"), "SIMILARITY_REVIEW_EVIDENCE_REQUIRED")
        timestamp(review.get("reviewed_at"), "SIMILARITY_REVIEW_TIMESTAMP_REQUIRED")
        confirmed[pair] = review

    entries, aliases = [], {}
    for first, second in combinations(sorted(assets), 2):
        a, b = assets[first], assets[second]
        same_doc = a["physical_document_id"] == b["physical_document_id"]
        cross_split = a["split"] != b["split"]
        if a["pixel_sha256"] == b["pixel_sha256"]:
            kind = "EXACT_BYTES" if a["asset_sha256"] == b["asset_sha256"] else "EXACT_DECODED_PIXELS"
            if not same_doc:
                raise DatasetError("DUPLICATE_SPLIT_LEAKAGE" if cross_split else "DUPLICATE_IDENTITY_CONFLICT")
            if submissions[first] != submissions[second] or len(submissions[first]) != 1:
                raise DatasetError("DUPLICATE_REVISION_CONFLICT")
            aliases[second] = aliases.get(first, first)
            entries.append({"image_ids": [first, second], "kind": kind, "status": "VERIFIED_ALIAS"})
            continue
        distance = (int(a["perceptual_dhash64"], 16) ^ int(b["perceptual_dhash64"], 16)).bit_count()
        if distance <= REVIEW_DISTANCE and not same_doc:
            checked = confirmed.pop((first, second), None)
            if checked and checked.get("pixel_sha256") != [a["pixel_sha256"], b["pixel_sha256"]]:
                raise DatasetError("SIMILARITY_REVIEW_SOURCE_MISMATCH")
            entries.append({"image_ids": [first, second], "kind": "VISUAL_CANDIDATE", "distance": distance,
                            "cross_split": cross_split, "status": "REVIEWED_DISTINCT" if checked else "MANUAL_REVIEW"})
    if any(len(ids) > 1 for ids in submissions.values()):
        raise DatasetError("REUSED_IMAGE_AS_NEW_REVISION")
    if confirmed:
        raise DatasetError("STALE_SIMILARITY_REVIEW")
    return entries, aliases


def inventory(manifest, root):
    if manifest.get("dataset_version") != VERSION:
        raise DatasetError("UNSUPPORTED_DATASET_VERSION")
    try:
        base, assets = validate_inventory(manifest, root, inspect_field_asset=inspect_asset)
    except DatasetError:
        raise
    except ValueError as error:
        if "same split" in str(error):
            raise DatasetError("TRANSACTION_CHAIN_LEAKAGE") from None
        if "revision" in str(error).lower() or "Submission points" in str(error):
            raise DatasetError("REVISION_IDENTITY_CONFLICT") from None
        raise DatasetError("INVALID_INVENTORY") from None

    documents = base["documents"]
    groups = {}
    for doc_id, doc in documents.items():
        group = required_id(doc.get("split_group_id"), "SPLIT_GROUP_REQUIRED")
        if groups.setdefault(group, doc["split"]) != doc["split"]:
            raise DatasetError("TRANSACTION_CHAIN_LEAKAGE")
        relations = doc.get("related_documents", [])
        if doc["document_type"] == "SUPPORTING_DOCUMENT" and not relations:
            raise DatasetError("SUPPORTING_DOCUMENT_LINK_REQUIRED")
        for link in relations:
            if link["physical_document_id"] not in documents or link["physical_document_id"] == doc_id:
                raise DatasetError("INVALID_RELATED_DOCUMENT")
            required_id(link.get("association_review_ref"), "RELATION_REVIEW_REQUIRED")
        for link in [*doc.get("related_receipts", []), *relations]:
            related = documents[link["physical_document_id"]]
            required_id(link.get("association_review_ref"), "RELATION_REVIEW_REQUIRED")
            if related["split_group_id"] != group:
                raise DatasetError("TRANSACTION_CHAIN_GROUP_MISMATCH")
        for item in doc["submissions"]:
            timestamp(item.get("ingestion_timestamp"), "INGESTION_TIMESTAMP_REQUIRED")
    findings, aliases = duplicate_review(documents, assets, manifest.get("similarity_reviews", []))
    return base, assets, findings, aliases
