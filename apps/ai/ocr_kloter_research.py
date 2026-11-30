"""Offline identification proposals; receipt eligibility stays with NestJS."""

import re

from ocr_table_geometry import project_box
from ocr_table_rows import overlap


SUPPLIER = re.compile(r"\b(?:NAMA\s+)?PENGIRIM\s*[:=.-]?\s+([A-Z][A-Z .'-]{2,60})\s*$")
VEHICLE = re.compile(r"\b(?:NO\.?\s*(?:KENDARAAN|POLISI)|KENDARAAN|NOPOL|PLAT)\s*[:=.-]?\s+"
                     r"([A-Z]{1,2}[ -]*[0-9]{1,4}(?:[ -]*[A-Z]{1,3})?)\s*$")


def scoped_lines(layout, group):
    label = next((column for column in layout.columns if column.key == "cane_label"), None)
    if label is None or not group.rows:
        return []
    left, right, top, bottom = label.left, label.right, group.rows[0].top, group.rows[-1].bottom
    if group.color_region:
        x, y, width, height = group.color_region
        left, right = max(left, x), min(right, x + width)
        top, bottom = max(top, y), min(bottom, y + height)
    if left >= right or top >= bottom:
        return []
    matches = []
    for token in layout.source_tokens:
        if not token.bbox or (token.confidence or 0) < .72:
            continue
        box = project_box(token.bbox, layout.frame.from_source, layout.source_size, layout.frame.raster.size)
        if box and overlap(box, (left, top, right, bottom)) >= .70:
            x, y, width, height = box
            matches.append((y + height / 2, x, height, token))
    lines = []
    for y, x, height, token in sorted(matches, key=lambda item: item[:2]):
        if not lines or abs(y - lines[-1][0]) > .45 * min(height, lines[-1][1]):
            lines.append((y, height, []))
        lines[-1][2].append((x, token))
    return [[token for _, token in sorted(line, key=lambda item: item[0])] for _, _, line in lines]


def identity_proposals(layout, asset):
    result = []
    first_row = 0
    for index, group in enumerate(layout.groups):
        lines = [(" ".join(token.text for token in line), line) for line in scoped_lines(layout, group)]
        fields = {}
        for key, pattern in (("supplier_name", SUPPLIER), ("vehicle_number", VEHICLE)):
            values = {}
            for raw, tokens in lines:
                match = pattern.search(raw.upper().strip())
                if not match or min(token.confidence or 0 for token in tokens) < .88:
                    continue
                value = " ".join(match[1].split())
                values.setdefault(value, []).extend(token.evidence(asset) for token in tokens)
            fields[key] = [{"value": value, "evidence": evidence} for value, evidence in values.items()]
        counts = [len(values) for values in fields.values()]
        status = "PAIR_FOR_BACKEND_REVIEW" if counts == [1, 1] else "AMBIGUOUS" if any(counts) else "UNKNOWN"
        # The experimental pair is not a lot ID. The signed-receipt match can
        # only be evaluated by the backend at the factory/tenant boundary.
        result.append({"group": index, "first_row": first_row, "rows": len(group.rows),
                       "boundary_evidence": group.evidence, "color_region": group.color_region,
                       "identity_status": status, "candidates": fields, "backend_review_required": True})
        first_row += len(group.rows)
    return result


REVIEW_REASONS = frozenset({"CANDIDATE_COMPARISON", "GRADE_HASIL_CONSISTENCY", "FIELD_MISMATCH", "MANUAL_REVIEW"})


def evaluate_vision_advice(catalog, advisor_output):
    """Check a simulated provider response against OCR-owned IDs and physical rows."""
    if not isinstance(advisor_output, dict) or set(advisor_output) != {"reason", "candidate_ids"}:
        return {"status": "REJECTED", "reason": "UNSUPPORTED_RESPONSE"}
    reason = advisor_output["reason"]
    ids = advisor_output["candidate_ids"]
    if not isinstance(reason, str) or reason not in REVIEW_REASONS or not isinstance(ids, list):
        return {"status": "REJECTED", "reason": "UNSUPPORTED_RESPONSE"}
    if any(not isinstance(key, str) or key not in catalog for key in ids) or len(set(ids)) != len(ids):
        return {"status": "REJECTED", "reason": "UNKNOWN_OR_DUPLICATE_CANDIDATE"}
    candidates = [catalog[key] for key in ids]
    if any(not item["evidence"] for item in candidates):
        return {"status": "REJECTED", "reason": "MISSING_SOURCE_EVIDENCE"}
    if reason == "GRADE_HASIL_CONSISTENCY" and (
        len(candidates) != 2 or {item["field"] for item in candidates} != {"grade", "hasil_kg"}
        or len({item["row"] for item in candidates}) != 1
    ):
        return {"status": "REJECTED", "reason": "GRADE_HASIL_PHYSICAL_ROW_CONFLICT"}
    if reason == "CANDIDATE_COMPARISON" and (
        len(candidates) < 2 or len({(item["field"], item["row"]) for item in candidates}) != 1
    ):
        return {"status": "REJECTED", "reason": "NOT_ALTERNATIVES_FOR_ONE_CELL"}
    if reason == "FIELD_MISMATCH" and len(candidates) < 2:
        return {"status": "REJECTED", "reason": "MISMATCH_NEEDS_MULTIPLE_REFERENCES"}
    return {"status": "REVIEW_ONLY", "reason": reason, "candidate_ids": ids}

