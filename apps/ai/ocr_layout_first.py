"""Offline layout-first production-note experiment using the existing extraction shape."""

from dataclasses import asdict, dataclass
import re

import ocr_parser as parser
from ocr_lab_images import point
from ocr_cell_recognition import CRITICAL, Cell, Observation, resolve
from ocr_service import NOTE_SCHEMA_VERSION, NOTE_TEMPLATE_VERSION
from ocr_table_columns import Column, fit_columns, headers, local_tokens
from ocr_table_geometry import Frame, local_frame, project_box
from ocr_table_rows import Group, Row, block_groups, find_rows, overlap


@dataclass
class Layout:
    frame: Frame
    columns: list[Column]
    rows: list[Row]
    groups: list[Group]
    observations: dict[tuple[int, str], list[Observation]]
    cells: dict[tuple[int, str], Cell]
    source_size: tuple[int, int]
    source_tokens: list[parser.Token]
    diagnostics: dict


def detect(image, tokens):
    initial, disputed = headers(tokens)
    frame = local_frame(image, [item[1] for item in initial.values()])
    local = local_tokens(tokens, frame, image.size)
    proposals, other_disputed = headers(local)
    columns = fit_columns(proposals, frame) if proposals else []
    rows, pitch, rules = find_rows(frame, columns, local)
    groups, sticky_regions = block_groups(frame, columns, rows, pitch, rules)
    observations, cells = {}, {}
    pairs = [(token, box) for token in tokens if
             (box := project_box(token.bbox, frame.from_source, image.size, frame.raster.size))]
    for row_index, row in enumerate(rows):
        for column in columns:
            if column.key == "cane_label":
                continue
            box = (column.left, row.top, column.right, row.bottom)
            key = (row_index, column.key)
            cells[key] = Cell(column.key, row_index, box, row.ruled and column.ruled)
            observations[key] = [Observation(token, local_box, "page") for token, local_box in pairs
                                 if overlap(local_box, box) >= .35]
    diagnostic = {"page_candidate": frame.page_quad, "table_quad": frame.table_quad, "rectified": frame.applied,
                  "geometry_reason": frame.reason, "tilt_deg": frame.tilt, "local_size": frame.raster.size,
                  "from_source": frame.from_source, "to_source": frame.to_source,
                  "ambiguous_headers": sorted(set(disputed) | set(other_disputed)),
                  "columns": [asdict(column) for column in columns], "rows": [asdict(row) for row in rows],
                  "row_rules": rules, "row_pitch": pitch, "sticky_regions": sticky_regions,
                  "groups": [{"rows": len(group.rows), "boundary_evidence": group.evidence,
                              "color_region": group.color_region} for group in groups],
                  "rule_segments": {"horizontal": len(frame.horizontal), "vertical": len(frame.vertical)}}
    return Layout(frame, columns, rows, groups, observations, cells, image.size, tokens, diagnostic)


def label_for(layout, group, asset):
    column = next((column for column in layout.columns if column.key == "cane_label"), None)
    if not column:
        return parser.field("cane_label", [], asset, "AMBIGUOUS")
    left, right = column.left, column.right
    top, bottom = group.rows[0].top, group.rows[-1].bottom
    if group.color_region:
        x, y, w, h = group.color_region
        left, right, top, bottom = x, x + w, y, y + h
    region = (left, top, right, bottom)
    tokens = []
    for token in layout.source_tokens:
        local_box = project_box(token.bbox, layout.frame.from_source, layout.source_size, layout.frame.raster.size)
        if local_box is not None and overlap(local_box, region) >= .70:
            tokens.append(token)
    tokens = [t for line in parser.rows(tokens) for t in line]
    cane = parser.field("cane_label", tokens, asset, "AMBIGUOUS")
    identifiers = [t.text for t in tokens if (t.confidence or 0) >= .88 and
                   re.fullmatch(r"[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+", t.text)]
    if group.evidence == "COLOR_STICKY" and len(identifiers) == 1:
        cane.update(normalized_value=identifiers[0], status="READ")
    else:
        cane.update(normalized_value=None, status="AMBIGUOUS")
        if not cane["evidence"]:
            full = project_box((left, top, right - left, bottom - top), layout.frame.to_source,
                               layout.frame.raster.size, layout.source_size)
            if full:
                cane["evidence"] = [parser.Token("", None, full).evidence(asset)]
    return cane


def structure(layout, asset):
    if not layout.groups:
        return None
    issues, blocks = [], []
    row_index = 0
    for index, group in enumerate(layout.groups, 1):
        batches = []
        for _ in group.rows:
            fields = {}
            for key in parser.COLUMNS.values():
                if key == "cane_label":
                    continue
                cell = layout.cells.get((row_index, key))
                observations = layout.observations.get((row_index, key), [])
                if cell and key in CRITICAL:
                    fields[key] = resolve(cell, observations, asset)
                else:
                    enclosed = [item.token for item in observations if overlap(item.local_box, cell.box) >= .72] if cell else []
                    status = "AMBIGUOUS" if key in layout.diagnostics["ambiguous_headers"] else "NOT_PRESENT"
                    fields[key] = parser.field(key, enclosed, asset, status)
            batches.append({"pan_number": fields["pan_number"], "brix": fields["brix"], "brix_measurement_stage": "UNKNOWN",
                            "cooking": {key: fields[key] for key in ("isi_kg", "gamping", "jam_turun")},
                            "output": {key: fields[key] for key in ("grade", "hasil_kg")}, "unmapped_cells": []})
            row_index += 1
        cane = label_for(layout, group, asset)
        if cane["status"] != "READ":
            issues.append({"code": "KLOTER_REVIEW_REQUIRED", "severity": "WARNING", "field_path": f"cane_blocks.{index - 1}.cane_label",
                           "message": "Identitas kloter perlu diperiksa dari evidence sumber."})
        for position, row in enumerate(batches, 1):
            row["row_reference"] = f"ROW-{position}"
        blocks.append({"block_reference": f"BLOCK-{index}", "cane_label": cane, "batches": batches,
                       "kloter_match": {"status": "NOT_ATTEMPTED", "candidate_kloter_id": None, "match_method": "NONE"}})
    source_heads, _ = headers(layout.source_tokens)
    top = min((token.center[1] for _, token in source_heads.values()), default=0)
    prior = [token for token in layout.source_tokens if token.center[1] < top]
    return {"schema_version": NOTE_SCHEMA_VERSION, "template_version": NOTE_TEMPLATE_VERSION, "document_type": "PRODUCTION_NOTE",
            "issues": issues, "header": parser.key_values(parser.rows(prior), parser.PRODUCTION, asset),
            "cane_blocks": blocks, "unmapped_columns": []}


def output_geometry(layout):
    """Map the two cells of a visibly bounded row back to original pixels."""
    columns = {column.key: column for column in layout.columns}
    output = [columns[key] for key in ("grade", "hasil_kg") if key in columns]
    body = [column for column in layout.columns if column.key != "cane_label"]
    if len(output) != 2 or not all(column.ruled for column in output):
        return None
    width, height = layout.frame.raster.size
    source_width, source_height = layout.source_size
    left = min(column.left for column in output) * width
    right = max(column.right for column in output) * width
    pivot = width * (min(column.left for column in body) + max(column.right for column in body)) / 2
    rules = [rule for rule in layout.frame.horizontal if rule.span[0] <= left and rule.span[1] >= right]

    def edge(y):
        # find_rows may extrapolate the first or last cut. Proof requires
        # observed ink spanning both output cells at both row boundaries.
        candidates = [rule for rule in rules if abs(rule.at(pivot) - y * height) <= max(3, .006 * height)]
        return min(candidates, key=lambda rule: abs(rule.at(pivot) - y * height), default=None)

    def geometry(row):
        if not row.ruled or (row.bottom - row.top) * height < 12:
            return None
        top, bottom = edge(row.top), edge(row.bottom)
        if top is None or bottom is None or top is bottom:
            return None
        result = {"coordinate_space": "ORIGINAL_IMAGE_NORMALIZED"}
        for column in output:
            l, r = column.left * width, column.right * width
            if any(top.at(x) >= bottom.at(x) for x in (l, r)):
                return None
            corners = ((l, top.at(l)), (r, top.at(r)), (r, bottom.at(r)), (l, bottom.at(l)))
            try:
                original = [point(layout.frame.to_source, x, y) for x, y in corners]
            except ValueError:
                return None
            if any(not (0 < x < source_width and 0 < y < source_height) for x, y in original):
                return None
            result[column.key] = [[x / source_width, y / source_height] for x, y in original]
        return result

    return [[geometry(row) for row in group.rows] for group in layout.groups]
