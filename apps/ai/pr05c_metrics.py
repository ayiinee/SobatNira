"""OCR metric definitions for the offline lab. All geometry is in source space."""
from collections import Counter
from decimal import Decimal
from itertools import combinations
from math import isfinite
import re

METRIC_VERSION = "pr05c1-v1"
MIN_IOU = .50
NUMERIC_FIELDS = {"hasil_kg", "net_weight_kg", "brix", "isi_kg", "gamping"}


def center_inside(box, region):
    x, y, w, h = box
    left, top, width, height = region
    return left <= x + w / 2 <= left + width and top <= y + h / 2 <= top + height


def edit_distance(expected, observed):
    previous = list(range(len(observed) + 1))
    for index, first in enumerate(expected, 1):
        current = [index]
        for j, second in enumerate(observed, 1):
            current.append(min(current[-1] + 1, previous[j] + 1, previous[j - 1] + (first != second)))
        previous = current
    return previous[-1]


def rate(numerator, denominator):
    return numerator / denominator if denominator else None


def proportion(correct, reference):
    return {"status": "EVALUABLE" if reference else "NOT_EVALUABLE", "correct": correct if reference else None,
            "reference": reference, "accuracy": rate(correct, reference)}


def detection_counts(tp, fp, fn):
    return {"status": "EVALUABLE", "reference": tp + fn, "predictions": tp + fp, "tp": tp, "fp": fp, "fn": fn,
            "precision": rate(tp, tp + fp), "recall": rate(tp, tp + fn), "f1": rate(2 * tp, 2 * tp + fp + fn)}


def iou(a, b):
    if a is None or b is None:
        return 0.0
    x, y, w, h = a
    u, v, p, q = b
    common = max(0, min(x + w, u + p) - max(x, u)) * max(0, min(y + h, v + q) - max(y, v))
    return rate(common, w * h + p * q - common) or 0.0


def matched_detection(reference, candidates, score):
    """Maximum one-to-one cardinality. Candidate order breaks equal scores deterministically."""
    if reference is None:
        return {"status": "NOT_EVALUABLE", "reference": None, "predictions": len(candidates),
                "tp": None, "fp": None, "fn": None, "precision": None, "recall": None, "f1": None}, {}
    ranked = []
    for candidate in candidates:
        scores = [(score(candidate, truth), index) for index, truth in enumerate(reference)]
        ranked.append(sorted((item for item in scores if item[0] > 0), key=lambda item: (-item[0], item[1])))
    owners = {}

    def assign(prediction, visited):
        for _, target in ranked[prediction]:
            if target in visited:
                continue
            visited.add(target)
            if target not in owners or assign(owners[target], visited):
                owners[target] = prediction
                return True
        return False

    for index in range(len(candidates)):
        assign(index, set())
    matched = {prediction: target for target, prediction in owners.items()}
    total = len(matched)
    return detection_counts(total, len(candidates) - total, len(reference) - total), matched


def bbox_detection(reference, candidates):
    def score(candidate, truth):
        overlap = iou(candidate.get("source_bbox"), truth.get("source_bbox"))
        return overlap if overlap >= MIN_IOU else 0
    stats, matches = matched_detection(reference, candidates, score)
    stats["iou_threshold"] = MIN_IOU
    stats["mean_matched_iou"] = rate(sum(iou(candidates[i].get("source_bbox"), reference[j]["source_bbox"])
                                         for i, j in matches.items()), len(matches))
    return stats, matches


def anchor_alignment(reference, candidates):
    def score(candidate, truth):
        anchor = candidate.get("hasil_anchor")
        return float(anchor is not None and center_inside(anchor, truth["source_bbox"]))
    return matched_detection(reference, candidates, score)


def evidence_in(evidence, region, asset):
    if evidence.get("asset_id") != asset or evidence.get("coordinate_space") != "ORIGINAL_IMAGE_NORMALIZED":
        return False
    box = evidence.get("bbox")
    if not isinstance(box, (tuple, list)) or len(box) != 4 or not all(type(v) in (int, float) and isfinite(v) for v in box):
        return False
    x, y, w, h = box
    return 0 <= x < 1 and 0 <= y < 1 and w > 0 and h > 0 and x + w <= 1+1e-9 and y + h <= 1+1e-9 and center_inside(box, region)


def number(value):
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        return None
    text = str(value).strip()
    return Decimal(text.replace(",", ".")) if re.fullmatch(r"[+-]?\d+(?:[.,]\d+)?", text) else None


def matching_pairs(rows):
    groups = {}
    for row, block in rows:
        groups.setdefault(block, []).append(row)
    return Counter(frozenset(pair) for group in groups.values() for pair in combinations(group, 2))


def score_fields(reference, tokens, headers, predicted_rows, matches, image_id):
    fields = reference.get("fields", [])
    keys = [(field.get("row_id"), field["field"]) for field in fields]
    if len(keys) != len(set(keys)):
        raise ValueError("Duplicate ground-truth field")
    predictions = {row_id: predicted_rows[index]["fields"] for index, row_id in matches.items()}
    assignments = [[] for _ in fields]
    ambiguous = 0
    for token in tokens:
        hits = [index for index, field in enumerate(fields) if center_inside(token.bbox, field["source_bbox"])]
        if len(hits) == 1:
            assignments[hits[0]].append(token)
        elif len(hits) > 1:
            ambiguous += 1

    by_field, details = {}, []
    chars = words = char_errors = word_errors = raw_exact = raw_num_correct = raw_num_total = 0
    for field, candidates in zip(fields, assignments, strict=True):
        row, name = field.get("row_id"), field["field"]
        candidates.sort(key=lambda token: (token.center[1] // .01, token.center[0]))
        raw = " ".join(token.text for token in candidates)
        expected = field["raw_transcription"]
        raw_exact += raw == expected
        chars += len(expected)
        words += len(expected.split())
        char_errors += edit_distance(expected, raw)
        word_errors += edit_distance(expected.split(), raw.split())
        value = field["normalized_value"]
        numeric = name in NUMERIC_FIELDS
        gold_number = number(value) if numeric else None
        if gold_number is not None:
            raw_num_total += 1
            raw_num_correct += number(raw) == gold_number
        reading = (headers if row is None else predictions.get(row, {})).get(name, {})
        value_read = reading.get("normalized_value")
        aligned = any(evidence_in(e, field["source_bbox"], image_id) for e in reading.get("evidence", []))
        read = reading.get("status") == "READ"
        equal = (gold_number is not None and number(value_read) == gold_number) if numeric else value_read == value
        correct = read and aligned and equal
        metric = by_field.setdefault(name, Counter(reference=0, correct=0, aligned=0, read=0))
        metric.update(reference=1, correct=int(correct), aligned=int(aligned and read), read=int(read))
        details.append({"row_id":row,"field":name,"raw":raw,"raw_exact":raw == expected,
                        "aligned_read":aligned and read,"structured_exact":correct})
    correct_keys = {(cell["row_id"], cell["field"]) for cell in details if cell["structured_exact"]}
    lookup = set(keys)
    pairs = {row for row, name in keys if row is not None and name == "grade" and (row, "hasil_kg") in lookup}
    if "grade_hasil_pairs" in reference:
        pairs &= {item["row_id"] for item in reference["grade_hasil_pairs"] if item["pair_verified"]}
    pairing = proportion(sum((row,"grade") in correct_keys and (row,"hasil_kg") in correct_keys for row in pairs), len(pairs))
    fields_result = {name: {**proportion(tally["correct"], tally["reference"]), "aligned":tally["aligned"], "reads":tally["read"]}
                     for name, tally in sorted(by_field.items())}
    for important in ("grade","hasil_kg","pan_number"):
        fields_result.setdefault(important, proportion(0, 0))
    return {"raw": {"exact": proportion(raw_exact, len(fields)), "characters":chars,"character_errors":char_errors,
                    "cer":rate(char_errors,chars),"words":words,"word_errors":word_errors,"wer":rate(word_errors,words),
                    "tokens_with_multiple_cell_candidates":ambiguous},
            "raw_numeric_exact":proportion(raw_num_correct,raw_num_total),
            "structured_numeric_exact":proportion(sum(by_field[key]["correct"] for key in NUMERIC_FIELDS & by_field.keys()),
                         sum(by_field[key]["reference"] for key in NUMERIC_FIELDS & by_field.keys())),
            "fields":fields_result,"grade_hasil_pairing":pairing,"cells":details}


def score_run(reference, tokens, predictions, image_id):
    row_boxes = reference.get("row_regions")
    row_anchors = reference.get("rows")
    row_metric, rows = bbox_detection(row_boxes, predictions["rows"])
    anchor_metric, anchors = anchor_alignment(row_anchors, predictions["rows"])
    field_refs, field_rows = (row_boxes, rows) if row_boxes is not None else (row_anchors, anchors)
    field_matches = {index: field_refs[target]["row_id"] for index, target in field_rows.items()}
    block_metric, blocks = bbox_detection(reference.get("blocks"), predictions["blocks"])
    sticky_metric, _ = bbox_detection(reference.get("sticky_notes"), predictions["stickies"])
    color_metric, color_matches = bbox_detection(reference.get("color_regions"), predictions["stickies"])
    color_eligible = [(index, truth["color"]) for index, target in color_matches.items()
                      if (truth := reference["color_regions"][target]).get("color")]
    color_classification = proportion(sum(predictions["stickies"][index].get("color") == color
                                          for index,color in color_eligible),len(color_eligible))
    color_end_to_end = proportion(color_classification["correct"] or 0,
                                  sum(bool(item.get("color")) for item in reference.get("color_regions") or []))
    metrics = score_fields(reference, tokens, predictions["header"], predictions["rows"], field_matches, image_id)
    associations = None
    if row_boxes is not None and reference.get("blocks") is not None:
        ids = {index:reference["blocks"][target]["block_id"] for index,target in blocks.items()}
        eligible = [entry for entry in row_boxes if entry.get("block_id") in {item["block_id"] for item in reference["blocks"]}]
        associations = proportion(sum(row_boxes[target] in eligible and
                            ids.get(predictions["rows"][index]["block_index"]) == row_boxes[target]["block_id"]
                            for index,target in rows.items()),len(eligible))
    pairs = {"status":"NOT_EVALUABLE"}
    if field_refs is not None and all(row.get("block_id") for row in field_refs):
        expected = matching_pairs((row["row_id"],row["block_id"]) for row in field_refs)
        observed = matching_pairs((field_matches.get(index,("unmatched",index)),row["block_index"])
                                  for index,row in enumerate(predictions["rows"]))
        tp = sum((expected & observed).values())
        pairs = detection_counts(tp, sum(observed.values())-tp, sum(expected.values())-tp)
    reference_ids = {field_matches[index]: {
        "row_reference": row.get("row_reference"),
        "block_reference": predictions["blocks"][row["block_index"]].get("block_reference")}
        for index,row in enumerate(predictions["rows"]) if index in field_matches}
    return {**metrics,"metric_version":METRIC_VERSION,"row_detection":row_metric,"hasil_anchor_detection":anchor_metric,
            "block_detection":block_metric,"row_to_block_association":associations or proportion(0,0),
            "row_pair_membership":pairs,"sticky_note_detection":sticky_metric,
            "sticky_boundary_accuracy":{"status": "EVALUABLE" if sticky_metric["tp"] else "NOT_EVALUABLE",
                                        "matched":sticky_metric["tp"],"mean_iou":sticky_metric["mean_matched_iou"]},
            "color_region_detection":color_metric,"color_classification":color_classification,
            "color_classification_end_to_end":color_end_to_end,"matched_reference_ids":reference_ids,
            "matched_block_references":{reference["blocks"][target]["block_id"]:predictions["blocks"][index].get("block_reference")
                                        for index,target in blocks.items()}}

