from dataclasses import dataclass
from bisect import bisect_right
from datetime import date
from itertools import takewhile
from math import atan, cos, degrees, isfinite, sin
import re
from statistics import fmean, median


@dataclass(frozen=True)
class Token:
    text: str
    confidence: float | None
    bbox: tuple[float, float, float, float]
    origin: tuple[float, float, float, float] | None = None  # source box when bbox is deskewed

    @property
    def center(self):
        x, y, width, height = self.bbox
        return x + width / 2, y + height / 2

    def evidence(self, asset_id):
        return {"asset_id": asset_id, "coordinate_space": "ORIGINAL_IMAGE_NORMALIZED", "bbox": list(self.origin or self.bbox)}


TRUCK = {
    "TANGGAL": "arrival_date", "PENGIRIM": "supplier_name", "NO KENDARAAN": "vehicle_number",
    "BRIX": "brix", "BERAT BERSIH": "net_weight_kg", "JENIS TEBU": "cane_type",
}
PRODUCTION = {"TGL": "production_date", "SIF": "shift", "CHEF": "chef"}
COLUMNS = {
    "TEBU": "cane_label", "WAJAN": "pan_number", "BRIX": "brix", "ISI": "isi_kg", "GAMPING": "gamping",
    "JAM TURUN": "jam_turun", "GRADE": "grade", "HASIL": "hasil_kg",
}
WEIGHTS = {"net_weight_kg", "isi_kg", "isi_previous_kg", "tambah_kg", "hasil_kg"}
COOKING_HEADERS = {"pan_number", "isi_kg", "gamping"}
SUPPLIER_MIN_CONFIDENCE = 0.90
TILT_DEGREES = (2, 30)
HEADER_WORDS = "|".join(re.escape(name) for name in sorted(COLUMNS, key=len, reverse=True))
HEADER_PATTERN = re.compile(HEADER_WORDS, re.I)
MERGED_HEADERS = re.compile(rf"(?:{HEADER_WORDS})(?:[\s|/,:;-]*(?:{HEADER_WORDS}))+", re.I)


@dataclass(frozen=True)
class Column:
    key: str | None
    token: Token
    center_x: float


def label(text):
    return " ".join(re.sub(r"[^A-Z0-9 ]", " ", text.upper()).split())


def complete_date(text, captured_on):
    """ISO date for a written one. Without a year it is the latest such day not after the photo."""
    value = text.strip(" :.")
    match = (re.fullmatch(r"(?P<y>\d{4})-(?P<m>\d{2})-(?P<d>\d{2})", value)
             or re.fullmatch(r"(?P<d>\d{1,2})\s*[-/. ]\s*(?P<m>\d{1,2})(?:\s*[-/. ]\s*(?P<y>\d{4}|\d{2}))?", value))
    if not match or not (match["y"] or captured_on):
        return None
    try:
        if match["y"]:
            return date(int(match["y"]) + (2000 if len(match["y"]) == 2 else 0), int(match["m"]), int(match["d"])).isoformat()
        day = date(captured_on.year, int(match["m"]), int(match["d"]))
        return (day if day <= captured_on else day.replace(year=day.year - 1)).isoformat()
    except ValueError:
        return None


def normalized(key, text):
    value = text.strip()
    if key in WEIGHTS or key == "brix":
        value = re.sub(r"\s*kg$", "", value, flags=re.I) if key in WEIGHTS else value
        if re.fullmatch(r"[0-9]{1,3}(?:\.[0-9]{3})+,\d+", value):
            value = value.replace(".", "")
        if key == "net_weight_kg" and re.fullmatch(r"\d{1,2}\.\d{3}", value):
            value = value.replace(".", "")  # A truck weight is written with a thousands dot: 9.500 is 9500 kg.
        if not re.fullmatch(r"\d+(?:,\d+|\.\d{1,2})?", value):
            return None
        number = float(value.replace(",", "."))
        return number if isfinite(number) else None
    if key in {"arrival_date", "production_date", "receipt_date"}:
        return complete_date(value, None)
    if key in {"jam_turun"}:
        match = re.fullmatch(r"([01]?\d|2[0-3])\s*[:.,-]\s*([0-5]\d)", value)
        return f"{int(match[1]):02}:{match[2]}" if match else None
    return value


def field(key, values, asset_id, missing="NOT_PRESENT"):
    text = " ".join(token.text for token in values) if values else None
    candidate = normalized(key, text) if text else None
    confidence = values[0].confidence if len(values) == 1 else None
    if key == "supplier_name" and values:
        confidence = min(token.confidence for token in values) if all(token.confidence is not None for token in values) else None
        if confidence is None or confidence < SUPPLIER_MIN_CONFIDENCE or not any(char.isalpha() for char in text):
            candidate = None
    return {
        "raw_value": text, "normalized_value": candidate,
        "status": ("READ" if candidate is not None else "AMBIGUOUS") if text else missing,
        "source": "PADDLE_OCR", "unit": "kg" if key in WEIGHTS else "CUSTOM_MEASURE" if key == "gamping" else None,
        "confidence": confidence,
        "evidence": [token.evidence(asset_id) for token in values],
    }


def rows(tokens):
    if not tokens:
        return []
    tolerance = median(token.bbox[3] for token in tokens) / 2
    grouped = []
    baseline = 0
    for token in sorted(tokens, key=lambda item: item.center[1]):
        if not grouped or token.center[1] - baseline > tolerance:
            grouped.append([])
            baseline = token.center[1]
        grouped[-1].append(token)
    return [sorted(row, key=lambda item: item.center[0]) for row in grouped]


def label_key(text, mapping):
    """Return (key, inline value) for "LABEL: value", "LABEL value" or a bare "LABEL"."""
    name, delimiter, inline = text.partition(":")
    if delimiter and (key := mapping.get(label(name))):
        return key, inline.strip()
    if key := mapping.get(label(text)):
        return key, ""
    words = text.split()
    for size in range(len(words) - 1, 0, -1):
        if key := mapping.get(label(" ".join(words[:size]))):
            return key, " ".join(words[size:])
    return None, ""


def exact_label(text, mapping):
    name, delimiter, _ = text.partition(":")
    return mapping.get(label(name if delimiter else text))


def key_values(lines, mapping, asset):
    found = {}
    for row in lines:
        taken = set()
        for index, token in enumerate(row):
            if index in taken:
                continue
            key, inline = label_key(token.text, mapping)
            if not key:
                continue
            values = [Token(inline, token.confidence, token.bbox, token.origin)] if inline else []
            # A supplier name may start with a label word ("Brix Jaya"); only an exact label ends it.
            stop = exact_label if key == "supplier_name" else (lambda text, names: label_key(text, names)[0])
            following = list(takewhile(lambda item: not stop(item[1].text, mapping),
                                       enumerate(row[index + 1:], index + 1)))
            if key == "supplier_name":
                chosen = following
            else:
                chosen = following[:1] if not values else []
            taken.update(position for position, _ in chosen)
            values.extend(item for _, item in chosen)
            entry = field(key, values, asset, missing="ILLEGIBLE")
            if key in found:
                prior = found[key]
                if entry["raw_value"] != prior["raw_value"]:
                    prior.update(status="AMBIGUOUS", normalized_value=None)
                    prior["evidence"].extend(item.evidence(asset) for item in values)
                continue
            found[key] = entry
    return {key: found.get(key) or field(key, [], asset) for key in mapping.values()}


def table_columns(row):
    columns = []
    for token in row:
        name = label(token.text)
        text = token.text.strip()
        if name in COLUMNS or not MERGED_HEADERS.fullmatch(text):
            columns.append(Column(COLUMNS.get(name), token, token.center[0]))
            continue
        # Paddle exposes one box for the entire merged header. Character offsets
        # guide column assignment, while evidence always uses the original OCR box.
        x, _, width, _ = token.bbox
        for match in HEADER_PATTERN.finditer(text):
            center = x + width * (match.start() + match.end()) / (2 * len(text))
            columns.append(Column(COLUMNS[label(match[0])], token, center))
    return sorted(columns, key=lambda column: column.center_x)


def production_cell(key, named, columns, borders, row, asset, image):
    column = next((i for i, candidate in enumerate(columns) if candidate.key == key), None)
    tokens = named.get(key, [])
    entry = field(key, tokens, asset, "ILLEGIBLE" if column is not None else "NOT_PRESENT")
    if (tokens or column is None or image is None or key not in {"grade", "hasil_kg"}
            or not named.get("pan_number") or not (named.get("isi_kg") or named.get("gamping"))):
        return entry
    center = columns[column].center_x
    left = borders[column - 1] if column else center - (borders[0] - center)
    right = borders[column] if column < len(borders) else center + (center - borders[-1])
    y = median(token.center[1] for token in row)
    height = median(token.bbox[3] for token in row)
    top, bottom = y - height, y + height
    if not (.01 <= left < center < right <= .99 and .01 <= top < bottom <= .99):
        return entry
    width = right - left
    left, right = left + width * .12, right - width * .12
    x1, x2 = round(left * image.width), round(right * image.width)
    y1, y2 = round(top * image.height), round(bottom * image.height)
    if x2 - x1 < 12 or y2 - y1 < 12:
        return entry
    # A missing OCR token is only evidence of a blank cell on clean, bright paper.
    darkest, lightest = image.crop((x1, y1, x2, y2)).convert("L").getextrema()
    if darkest < 238 or lightest - darkest > 14:
        return entry
    entry["status"] = "NOT_YET_FILLED" if key == "hasil_kg" and not named.get("grade") else "BLANK"
    entry["evidence"] = [Token("", None, (left, top, right - left, bottom - top)).evidence(asset)]
    return entry


def table(lines, columns, asset, image):
    borders = [(left.center_x + right.center_x) / 2 for left, right in zip(columns, columns[1:])]
    unknown = [{"header_raw": column.token.text, "column_reference": f"COLUMN-{index+1}", "status": "UNMAPPED",
                "evidence": [column.token.evidence(asset)]} for index, column in enumerate(columns) if column.key is None]
    blocks = []
    active = None
    for line in lines:
        if label(line[0].text).startswith("CATATAN"):
            break  # The footer is free text, not a cane block.
        cells = [[] for _ in columns]
        for token in line:
            cells[sum(token.center[0] >= border for border in borders)].append(token)
        named = {column.key: values for column, values in zip(columns, cells) if column.key}
        cane = named.get("cane_label", [])
        # A repeated explicit label starts a new block only when the label changes.
        if active is None or (cane and " ".join(token.text for token in cane) != active["cane_label"]["raw_value"]):
            active = {"block_reference": f"BLOCK-{len(blocks)+1}", "cane_label": field("cane_label", cane, asset),
                      "kloter_match": {"status": "NOT_ATTEMPTED", "candidate_kloter_id": None, "match_method": "NONE"},
                      "batches": []}
            blocks.append(active)
        if not any(named.get(key) for key in COLUMNS.values() if key != "cane_label"):
            continue
        values = {key: production_cell(key, named, columns, borders, line, asset, image)
                  for key in COLUMNS.values() if key != "cane_label"}
        unmapped = [{"header_raw": column.token.text, "cell_raw": " ".join(t.text for t in cell), "status": "UNMAPPED",
                     "evidence": [t.evidence(asset) for t in cell]}
                    for column, cell in zip(columns, cells) if column.key is None and cell]
        active["batches"].append({
            "row_reference": f"ROW-{len(active['batches'])+1}", "pan_number": values["pan_number"],
            "brix": values["brix"], "brix_measurement_stage": "UNKNOWN",
            "cooking": {key: values[key] for key in ("isi_kg", "gamping", "jam_turun")},
            "output": {key: values[key] for key in ("grade", "hasil_kg")}, "unmapped_cells": unmapped,
        })
    blocks = [block for block in blocks if block["batches"]]
    for index, block in enumerate(blocks, 1):
        block["block_reference"] = f"BLOCK-{index}"
    return blocks, unknown


def grid_rules(image, x, band_start):
    gray = image.convert("L")
    gray.thumbnail((1800, 2600))
    pixels = gray.load()
    width, height = gray.size
    samples = range(max(0, int((x - .12) * width)), min(width, int((x + .12) * width)), max(1, width // 260))
    if len(samples) < 20:
        return []
    groups = []
    radius = max(2, round(height * .0025))
    for y in range(max(radius, int(band_start * height)), height - radius):
        dark = sum(any(pixels[col, offset] < 105 for offset in range(y - radius, y + radius + 1)) for col in samples)
        if dark < .72 * len(samples):
            continue
        if not groups or y > groups[-1][-1] + 1:
            groups.append([])
        groups[-1].append(y)
    return [median(group) / height for group in groups]


def production_grid(tokens, asset, shared, image):
    if image is None or not any(label(t.text).startswith("DATA PRODUKSI") and t.bbox[1] < .25 for t in tokens):
        return None
    tebu = next((t for t in tokens if label(t.text) == "TEBU" and t.bbox[1] < .27), None)
    if tebu is None:
        return None
    x, y = tebu.center
    band = [t for t in tokens if abs(t.center[1] - y) <= max(.017, tebu.bbox[3] * .85) and t.center[0] > x]
    aliases = {"WAIAN": "pan_number", "151": "isi_kg", "1SI": "isi_kg", "IS1": "isi_kg", "CAMPING": "gamping"}
    jam = next((t for t in band if label(t.text) == "JAM"), None)
    turun = next((t for t in band if label(t.text) == "TURUN" and jam and abs(t.center[0] - jam.center[0]) < .02), None)
    columns = [Column(COLUMNS.get(label(t.text), aliases.get(label(t.text))), t, t.center[0])
               for t in sorted(band, key=lambda item: item.center[0]) if t != turun]
    if jam and turun:
        columns = [Column("jam_turun", column.token, column.center_x) if column.token == jam else column for column in columns]
    keys = [c.key for c in columns if c.key]
    if not COOKING_HEADERS | {"brix", "hasil_kg"} <= set(keys) or len(keys) != len(set(keys)):
        return None
    pan = next(c for c in columns if c.key == "pan_number")
    left = pan.center_x - min(.025, pan.token.bbox[2] / 2)
    columns = [c for c in columns if c.center_x >= left]
    cuts = grid_rules(image, x, y)
    if len(cuts) < 2:
        return None

    borders = [(a.center_x + b.center_x) / 2 for a, b in zip(columns, columns[1:])]
    body = [t for t in tokens if t.center[0] >= left and cuts[0] + .005 < t.center[1] < cuts[-1]]
    grouped = {}
    for row in rows(body):
        cells = [[] for _ in columns]
        for t in row:
            cells[bisect_right(borders, t.center[0])].append(t)
        named = {c.key: cell for c, cell in zip(columns, cells) if c.key}
        populated = sum(bool(named.get(key)) for key in ("brix", "isi_kg", "gamping", "hasil_kg", "jam_turun"))
        if populated < (1 if named.get("pan_number") else 2):
            continue
        row_y = median(t.center[1] for t in row)
        index = bisect_right(cuts, row_y) - 1
        batches = grouped.setdefault(index, [])
        values = {key: production_cell(key, named, columns, borders, row, asset, image)
                  for key in COLUMNS.values() if key != "cane_label"}
        unmapped = [{"header_raw": c.token.text, "cell_raw": " ".join(t.text for t in cell), "status": "UNMAPPED",
                     "evidence": [t.evidence(asset) for t in cell]}
                    for c, cell in zip(columns, cells) if not c.key and cell]
        batches.append({"row_reference": f"ROW-{len(batches)+1}", "pan_number": values["pan_number"],
                        "brix": values["brix"], "brix_measurement_stage": "UNKNOWN",
                        "cooking": {key: values[key] for key in ("isi_kg", "gamping", "jam_turun")},
                        "output": {key: values[key] for key in ("grade", "hasil_kg")}, "unmapped_cells": unmapped})

    blocks = []
    for i, batches in grouped.items():
        sticker = [t for row in rows([t for t in tokens if abs(t.center[0] - x) <= left - x
                   and cuts[i] < t.center[1] < cuts[i+1]]) for t in row if t.center[0] < left]
        cane = field("cane_label", sticker, asset)
        if sticker:
            cane.update(status="AMBIGUOUS", normalized_value=None)
        blocks.append({"block_reference": f"BLOCK-{len(blocks)+1}", "cane_label": cane,
                       "kloter_match": {"status": "NOT_ATTEMPTED", "candidate_kloter_id": None, "match_method": "NONE"},
                       "batches": batches})
    if not blocks:
        return None
    unknown = [{"header_raw": c.token.text, "column_reference": f"COLUMN-{i+2}", "status": "UNMAPPED",
                "evidence": [c.token.evidence(asset)]} for i, c in enumerate(columns) if not c.key]
    return {**shared, "document_type": "PRODUCTION_NOTE", "header": key_values(rows([t for t in tokens if t.center[1] < y - .025]), PRODUCTION, asset),
            "cane_blocks": blocks, "unmapped_columns": unknown}


def deskewed(tokens, image):
    """Rotate token centres so a tilted production header row becomes horizontal; evidence keeps source boxes."""
    heads = [token for token in tokens if label(token.text) in COLUMNS]
    if len({label(token.text) for token in heads}) < 4:
        return None
    aspect = image.height / image.width if image is not None else 1
    angle = tilt(heads, aspect)
    if angle is None or not TILT_DEGREES[0] <= abs(degrees(angle)) <= TILT_DEGREES[1]:
        return None
    return turned(tokens, angle, aspect)


def tilt(heads, aspect):
    xs = [token.center[0] for token in heads]
    ys = [token.center[1] * aspect for token in heads]
    mean_x, mean_y = fmean(xs), fmean(ys)
    spread = sum((x - mean_x) ** 2 for x in xs)
    return atan(sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys)) / spread) if spread > 0 else None


def turned(tokens, angle, aspect):
    c, s = cos(angle), sin(angle)

    def turn(token):
        x, y = token.center[0], token.center[1] * aspect
        cx, cy = x * c + y * s, (y * c - x * s) / aspect
        _, _, width, height = token.bbox
        # An upright word inside a tilted box is about as tall as the box minus the tilt of its width.
        height = max(height - width * abs(s) / aspect, height / 2)
        return Token(token.text, token.confidence, (cx - width / 2, cy - height / 2, width, height), token.origin or token.bbox)

    return [turn(token) for token in tokens]


def extract(tokens, asset, schema_version, template_version, image=None, document_type_hint=None, captured_on=None):
    from ocr_production_page import production_page

    shared = {"schema_version": schema_version, "template_version": template_version, "issues": []}
    if page := production_page(tokens, asset, shared, image, captured_on):
        return page
    note = None
    if (level := deskewed(tokens, image)) is not None:
        # Blank-cell checks crop the raster at token positions, so they stay off for rotated coordinates.
        note = read(level, asset, schema_version, template_version, None, document_type_hint)
    note = note or read(tokens, asset, schema_version, template_version, image, document_type_hint)
    for key in ("arrival_date", "production_date"):
        entry = (note or {}).get("header", {}).get(key)
        if entry and entry["status"] == "AMBIGUOUS" and (day := complete_date(entry["raw_value"], captured_on)):
            entry.update(status="READ", normalized_value=day)
    return note


def read(tokens, asset, schema_version, template_version, image=None, document_type_hint=None):
    lines = rows(tokens)
    shared = {"schema_version": schema_version, "template_version": template_version, "issues": []}
    if grid := production_grid(tokens, asset, shared, image):
        return grid
    for index, row in enumerate(lines):
        columns = table_columns(row)
        keys = [column.key for column in columns if column.key is not None]
        if COOKING_HEADERS <= set(keys) and len(keys) == len(set(keys)):
            blocks, unknown = table(lines[index + 1:], columns, asset, image)
            if any(batch["pan_number"]["raw_value"] and (
                batch["cooking"]["isi_kg"]["raw_value"] or batch["cooking"]["gamping"]["raw_value"]
            ) for block in blocks for batch in block["batches"]):
                return {**shared, "document_type": "PRODUCTION_NOTE", "header": key_values(lines[:index], PRODUCTION, asset),
                        "cane_blocks": blocks, "unmapped_columns": unknown}
    header = key_values(lines, TRUCK, asset)
    minimum_fields = 3 if document_type_hint == "TRUCK_ARRIVAL_NOTE" else 4
    if sum(value["status"] != "NOT_PRESENT" for value in header.values()) >= minimum_fields and all(
        header[key]["status"] != "NOT_PRESENT" for key in ("vehicle_number", "net_weight_kg")
    ):
        return {**shared, "document_type": "TRUCK_ARRIVAL_NOTE", "header": header, "cane_tag_reference": {
            "raw_value": None, "normalized_code": None, "status": "NOT_CAPTURED",
            "source_note": "Sumber label tebu memerlukan konfirmasi.",
        }}
    return None


def extracted_fields(value, path=""):
    if isinstance(value, dict):
        if "evidence" in value and "normalized_value" in value:
            yield path, value
            return
        items = value.items()
    elif isinstance(value, list):
        items = enumerate(value)
    else:
        return
    for key, child in items:
        yield from extracted_fields(child, f"{path}.{key}" if path else str(key))
