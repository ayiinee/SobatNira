"""The printed monthly production form: six kloter sections of five rows, each with one pasted receipt sticker."""

from bisect import bisect_right
from itertools import combinations
from math import degrees, radians, cos, sin, tan
import re
from statistics import median

from PIL import Image

from ocr_parser import Column, Token, complete_date, field, label, rows, tilt, turned

SECTIONS, ROWS = 6, 5
# Printed order with the centre and right edge of every column on the blank form. Misread or
# hidden titles are placed from these proportions, because the form itself never changes.
FORM = (
    ("production_date", ("TGL",), 43, 59), ("section", ("SIF", "CHEF"), 82, 106), ("cane_label", ("TEBU",), 225, 344),
    ("pan_number", ("WAJAN",), 363, 382), ("brix", ("BRIX",), 401, 419), ("isi_kg", ("ISI",), 455, 491),
    ("gamping", ("GAMPING",), 512, 533), ("tambah_kg", ("TAMBAH",), 552, 571), ("grade", ("GRADE",), 589, 607),
    ("hasil_kg", ("HASIL",), 628, 650), ("jam_turun", ("JAM", "TURUN"), 672, 694),
)
LEFT, WIDTH, SECTION_HEIGHT = 27, 667, 151
ORDER = {entry[0]: index for index, entry in enumerate(FORM)}
ISI = {"ISI", "I5I", "151", "1SI", "IS1", "15I", "I51"}
# Titles printed on one line; SIF/CHEF and JAM/TURUN are stacked above and below it.
LEVEL = {"production_date", "cane_label", "pan_number", "brix", "isi_kg", "gamping", "tambah_kg", "hasil_kg"}
GRADE = re.compile(r"AP|BP|CP|GGL", re.I)
ROW_KEYS = ("pan_number", "brix", "isi_kg", "gamping", "tambah_kg", "grade", "hasil_kg", "jam_turun")
SHIFTS = ("PAGI", "SIANG", "SORE", "MALAM")
STICKER = (("receipt_date", "TGLPROD"), ("supplier_name", "PENGIRIM"), ("brix", "BRIX"),
           ("cane_type", "JENISTEBU"), ("net_weight_kg", "BERATBERSIH"))


def distance(a, b):
    previous = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        current = [i]
        for j, y in enumerate(b, 1):
            current.append(min(previous[j] + 1, current[-1] + 1, previous[j - 1] + (x != y)))
        previous = current
    return previous[-1]


def title_key(word):
    word = label(word).replace(" ", "")
    if word in ISI:
        return "isi_kg"
    # Small slanted titles lose up to three of seven letters; order and alignment rule out chance matches.
    found = [(distance(word, name) / len(name), key) for key, names, *_ in FORM for name in names
             if distance(word, name) <= (0 if len(name) < 4 else int(len(name) * .45))]
    return min(found)[1] if found else None


def words(token):
    """The words of one OCR box, each with its proportional share of the box."""
    x, y, width, height = token.bbox
    size = len(token.text)
    return [Token(match[0], token.confidence, (x + width * match.start() / size, y, width * len(match[0]) / size, height),
                  token.origin or token.bbox) for match in re.finditer(r"\S+", token.text)]


def match_columns(tokens, aspect=1.5):
    """All printed columns from left to right, or None when this is not the form."""
    titles = [(key, word) for token in tokens if token.center[1] < .4 for word in words(token)
              if (key := title_key(word.text))]
    best = {}
    for (_, a), (_, b) in combinations([item for item in titles if item[0] in LEVEL], 2):
        run = b.center[0] - a.center[0]
        slope = (b.center[1] - a.center[1]) / run if run else 1
        if abs(slope) * aspect > tan(radians(15)):
            continue
        line = {}
        for key, word in titles:
            gap = abs(word.center[1] - a.center[1] - slope * (word.center[0] - a.center[0]))
            if gap < (.014 if key in LEVEL else .025) and (key not in line or gap < line[key][0]):
                line[key] = (gap, word)
        ordered = sorted(line, key=ORDER.get)
        if len(line) > len(best) and all(line[p][1].center[0] < line[q][1].center[0] for p, q in zip(ordered, ordered[1:])):
            best = line
    # TGL, SIF/CHEF and TAMBAH are printed as columns on this form only.
    if len(best) < 5 or not {"production_date", "section", "tambah_kg"} & best.keys():
        return None
    known = [(FORM[ORDER[key]][2], best[key][1].center[0]) for key in sorted(best, key=ORDER.get)]
    return [Column(key, best[key][1] if key in best else None, best[key][1].center[0] if key in best else place(known, center))
            for key, _, center, _ in FORM]


def place(known, x):
    """Position on the photo of a position on the blank form."""
    index = min(max(bisect_right([form for form, _ in known], x), 1), len(known) - 1)
    (a, left), (b, right) = known[index - 1], known[index]
    if not a <= x <= b:
        (a, left), (b, right) = known[0], known[-1]
        nearest = known[0] if x < a else known[-1]
        return nearest[1] + (x - nearest[0]) * (right - left) / (b - a)
    return left + (x - a) * (right - left) / (b - a)


def section_bounds(image, span, top, height):
    """Top and bottom of each printed section: rules that cross the whole span, at about the printed height apart."""
    gray = image.convert("L")
    gray.thumbnail((1800, 2600))
    x1, x2 = (round(min(max(x, 0), 1) * gray.width) for x in span)
    start = max(0, round(top * gray.height))
    if x2 - x1 < 40 or gray.height - start < 40:
        return []
    strip = gray.crop((x1, start, x2, gray.height))
    pixels = strip.load()
    samples = range(0, strip.width, max(1, strip.width // 200))
    radius = max(2, round(gray.height * .0025))
    paper = median(strip.resize((40, 40)).tobytes())
    dark = [sum(1 << index for index, x in enumerate(samples) if pixels[x, y] < paper * .72) for y in range(strip.height)]
    groups = []
    for y in range(strip.height):
        covered = 0
        for row in dark[max(0, y - radius):y + radius + 1]:
            covered |= row
        if covered.bit_count() < .82 * len(samples):
            continue
        if not groups or y > groups[-1][-1] + 1:
            groups.append([])
        groups[-1].append(y)
    lines = [(median(group) + start) / gray.height for group in groups]
    edge = next((y for y in lines if y - top < height * .45), None)
    if edge is None or len(lines) < 2:
        return []
    bounds = []
    while len(bounds) < SECTIONS and edge < .995:
        near = [y for y in lines if .7 * height <= y - edge <= 1.35 * height]
        following = min(near, key=lambda y: abs(y - edge - height)) if near else edge + height
        bounds.append((edge, min(following, 1)))
        edge = following
    return bounds


def isi_parts(text):
    """(total, part left over from the previous kloter) for "115" or "45 + 70"."""
    numbers = re.fullmatch(r"\s*(\d{1,3})\s*(?:\+\s*(\d{1,3})\s*)?", text)
    if not numbers:
        return None, None
    first = int(numbers[1])
    return (first + int(numbers[2]), first) if numbers[2] else (first, None)


def dated(tokens, key, asset, captured_on, missing):
    entry = field(key, tokens, asset, missing)
    if entry["raw_value"] and (day := complete_date(entry["raw_value"], captured_on)):
        entry.update(status="READ", normalized_value=day)
    return entry


def parse_sticker(tokens, asset, captured_on):
    found = {}
    for line in rows(tokens):
        letters = [(char, index, token) for token in line for index, char in enumerate(token.text.upper()) if char.isalnum()]
        text = "".join(char for char, _, _ in letters)
        marks = []
        for key, name in STICKER:
            if key in found:
                continue
            allowed = len(name) // 5 if len(name) > 4 else 0
            spots = [(distance(text[at:at + size], name), abs(size - len(name)), at, size)
                     for size in range(len(name) - allowed, len(name) + allowed + 1) for at in range(len(text) - size + 1)]
            if spots and (spot := min(spots))[0] <= allowed:
                marks.append((spot[2], spot[2] + spot[3], key))
        marks.sort()
        for (_, end, key), following in zip(marks, [*(mark[0] for mark in marks[1:]), len(letters)]):
            values = []
            for token in line:
                taken = [index for _, index, owner in letters[end:following] if owner is token]
                if not taken:
                    continue
                last = len(token.text) if following == len(letters) or letters[following][2] is not token else letters[following][1]
                if value := token.text[taken[0]:last].strip(" :;|"):
                    values.append(Token(value, token.confidence, token.bbox, token.origin))
            found[key] = dated(values, key, asset, captured_on, "BLANK") if key == "receipt_date" else field(key, values, asset, "BLANK")
    return {key: found.get(key) or field(key, [], asset) for key, _ in STICKER}


def parse_section(dates, notes, asset, captured_on):
    parts = [token for line in rows(notes) for token in line]
    named = [token for token in parts if min(distance(label(token.text), name) for name in SHIFTS) <= 1]
    if not named and parts and (len(parts) > 1 or len(label(parts[0].text)) < 3):
        named = parts[:1]
    chef = [token for token in parts if token not in named and label(token.text)]
    return {"production_date": dated(dates, "production_date", asset, captured_on, "BLANK"),
            "shift": field("shift", named[:1], asset, "BLANK"), "chef": field("chef", chef, asset, "BLANK")}


def has_ink(raster, box):
    """Whether a cell that OCR returned nothing for shows writing anyway."""
    left, top, right, bottom = box
    dx, dy = (right - left) * .18, (bottom - top) * .22
    crop = raster.crop((round((left + dx) * raster.width), round((top + dy) * raster.height),
                        round((right - dx) * raster.width), round((bottom - dy) * raster.height))).convert("L")
    if crop.width < 4 or crop.height < 4:
        return True
    values = crop.tobytes()
    limit = sorted(values)[int(len(values) * .8)] * .72
    lines = [values[start:start + crop.width] for start in range(0, len(values), crop.width)]
    # A printed rule that leans into the cell is not writing.
    lines = [line for line in lines if sum(value < limit for value in line) < .7 * crop.width]
    columns = [[value < limit for value in column] for column in zip(*lines)]
    side = len(columns) * .35
    ink = sum(sum(column) for index, column in enumerate(columns)
              if side <= index < len(columns) - side or sum(column) < .4 * len(column))
    return ink > len(values) * .035


def parse_row(cells, boxes, raster, asset):
    def entry(key):
        tokens = cells.get(key, [])
        return field(key, tokens, asset, "BLANK" if tokens or not has_ink(raster, boxes[key]) else "ILLEGIBLE")

    values = {key: entry(key) for key in ROW_KEYS}
    previous = None
    if values["isi_kg"]["raw_value"]:
        total, carried = isi_parts(values["isi_kg"]["raw_value"])
        if total is not None and total >= 30:
            values["isi_kg"].update(status="READ", normalized_value=total)
        else:
            values["isi_kg"].update(status="AMBIGUOUS", normalized_value=None)
        if carried is not None and values["isi_kg"]["status"] == "READ":
            previous = {**values["isi_kg"], "normalized_value": carried}
    unmapped = []
    if grade := values["grade"]["raw_value"]:
        if code := GRADE.fullmatch(label(grade)):
            values["grade"].update(status="READ", normalized_value=code[0].upper())
        elif any(char.isalpha() for char in grade):
            values["grade"].update(status="AMBIGUOUS", normalized_value=None)
        else:
            # The untitled column also carries small sums whose meaning the factory has not confirmed.
            unmapped.append({"header_raw": None, "cell_raw": grade, "status": "UNMAPPED", "evidence": values["grade"]["evidence"]})
            values["grade"] = field("grade", [], asset, "BLANK")
    if values["pan_number"]["raw_value"] and not re.fullmatch(r"[1-9]|1\d", values["pan_number"]["raw_value"].strip()):
        values["pan_number"].update(status="AMBIGUOUS", normalized_value=None)
    result = values["hasil_kg"]
    if result["status"] == "READ" and (not re.fullmatch(r"\d{2,3}", result["raw_value"].strip()) or (result["confidence"] or 0) < .8):
        result.update(status="AMBIGUOUS", normalized_value=None)
    if values["hasil_kg"]["status"] == "BLANK" and values["grade"]["status"] == "BLANK":
        values["hasil_kg"]["status"] = "NOT_YET_FILLED"
    cooking = {key: values[key] for key in ("isi_kg", "gamping", "jam_turun")}
    if previous:
        cooking["isi_previous_kg"] = previous
    return {"pan_number": values["pan_number"], "brix": values["brix"], "brix_measurement_stage": "UNKNOWN", "cooking": cooking,
            "output": {key: values[key] for key in ("grade", "hasil_kg", "tambah_kg")}, "unmapped_cells": unmapped}


def level(tokens, image, columns):
    """Tokens and raster with the title row horizontal."""
    heads = [column.token for column in columns if column.token and column.key in LEVEL]
    aspect = image.height / image.width
    angle = tilt(heads, aspect) if len(heads) > 2 else None
    if angle is None or abs(degrees(angle)) < .15:
        return tokens, image, columns
    c, s = cos(angle), sin(angle)
    raster = image.transform(image.size, Image.Transform.AFFINE, (c, -s, 0, s, c, 0), Image.Resampling.BILINEAR, fillcolor=(255, 255, 255))
    tokens = turned(tokens, angle, aspect)
    return tokens, raster, match_columns(tokens, aspect) or columns


def production_page(tokens, asset, shared, image, captured_on):
    if image is None or not (columns := match_columns(tokens, image.height / image.width)):
        return None
    tokens, raster, columns = level(tokens, image, columns)
    known = [(FORM[ORDER[column.key]][2], column.center_x) for column in columns if column.token]
    edges = [place(known, LEFT), *(place(known, right) for *_, right in FORM)]
    title_y = median(column.token.center[1] for column in columns if column.token and column.key in LEVEL)
    height = SECTION_HEIGHT / WIDTH * (edges[-1] - edges[0]) * raster.width / raster.height
    inset = (edges[3] - edges[0]) * .01
    bounds = section_bounds(raster, (edges[0] + inset, edges[3] - inset), title_y + .003, height)
    if not bounds:
        return None

    columns = {key: [] for key in ORDER}
    for token in tokens:
        # One box over several columns is cut where its words change column; a sticker line stays whole.
        groups = []
        for piece in words(token):
            column = min(max(bisect_right(edges, piece.center[0]) - 1, 0), len(FORM) - 1)
            if groups and groups[-1][0] == column:
                groups[-1][1].append(piece)
            else:
                groups.append((column, [piece]))
        if len(groups) == 1 or any(column == ORDER["cane_label"] for column, _ in groups):
            groups = [(min(max(bisect_right(edges, token.center[0]) - 1, 0), len(FORM) - 1), [token])]
        for column, items in groups:
            columns[FORM[column][0]].extend(items)

    def row_at(y):
        """Printed row of a height on the photo, counted through the page as a fraction."""
        index = min(max(bisect_right([top for top, _ in bounds], y) - 1, 0), len(bounds) - 1)
        top, bottom = bounds[index]
        return (index + (y - top) / (bottom - top)) * ROWS

    grid = [{} for _ in range(len(bounds) * ROWS)]
    drift = 0
    for key in ROW_KEYS:
        # Paper curves, so each column starts from where the rows were in the column to its left.
        places = [(row_at(item.center[1]) - drift, item) for item in columns[key]]
        places = [(at, item) for at, item in places if 0 <= at < len(grid)]
        for at, item in places:
            grid[int(at)].setdefault(key, []).append(item)
        if len(places) > 1:
            drift += .7 * median(at % 1 - .5 for at, _ in places)

    blocks = []
    for slot, (top, bottom) in enumerate(bounds, 1):
        step = (bottom - top) / ROWS
        cells = {key: [item for item in columns[key] if top <= item.center[1] < bottom]
                 for key in ("production_date", "section", "cane_label")}
        batches = []
        for index, row in enumerate(grid[(slot - 1) * ROWS:slot * ROWS]):
            row = {key: sorted(items, key=lambda item: item.center[0]) for key, items in row.items()}
            populated = sum(key in row for key in ("brix", "isi_kg", "gamping", "hasil_kg", "jam_turun"))
            if populated < (1 if "pan_number" in row else 2):
                continue
            boxes = {key: (edges[i], top + index * step, edges[i + 1], top + (index + 1) * step) for key, i in ORDER.items()}
            batches.append({"row_reference": f"ROW-{len(batches) + 1}", "slot": index + 1, **parse_row(row, boxes, raster, asset)})
        if not batches:
            continue
        sticker = [token for line in rows(cells["cane_label"]) for token in line]
        cane = field("cane_label", sticker, asset, "ILLEGIBLE")
        if sticker:
            # NestJS finds the kloter from the sticker and fills this in.
            cane.update(status="AMBIGUOUS", normalized_value=None)
        blocks.append({"block_reference": f"BLOCK-{len(blocks) + 1}", "slot": slot, "cane_label": cane,
                       "kloter_match": {"status": "NOT_ATTEMPTED", "candidate_kloter_id": None, "match_method": "NONE"},
                       "section": parse_section(cells["production_date"], cells["section"], asset, captured_on),
                       "sticker": parse_sticker(sticker, asset, captured_on), "batches": batches})
    if not blocks:
        return None
    results = [row["output"]["hasil_kg"] for block in blocks for row in block["batches"]
               if row["output"]["hasil_kg"]["status"] == "READ"]
    if len(results) > 3:
        usual = median(entry["normalized_value"] for entry in results)
        for entry in results:
            # A lost or swapped first digit still looks like a clean number, so a far outlier is asked.
            if not usual / 1.5 < entry["normalized_value"] < usual * 1.5:
                entry.update(status="AMBIGUOUS", normalized_value=None)
    return {**shared, "document_type": "PRODUCTION_NOTE", "header": {**blocks[0]["section"]},
            "cane_blocks": blocks, "unmapped_columns": []}
