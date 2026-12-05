"""Physical row and production-group proposals in table-local coordinates."""

from dataclasses import dataclass
from statistics import median

import cv2 as cv
import numpy as np

from ocr_table_geometry import clusters


@dataclass(frozen=True)
class Row:
    top: float
    bottom: float
    anchors: tuple[str, ...]
    ruled: bool

    @property
    def center(self):
        return (self.top + self.bottom) / 2


@dataclass(frozen=True)
class Group:
    rows: tuple[Row, ...]
    evidence: str
    color_region: tuple | None = None


def overlap(box, rectangle):
    x, y, w, h = box
    l, t, r, b = rectangle
    return max(0, min(x + w, r) - max(x, l)) * max(0, min(y + h, b) - max(y, t)) / (w * h) if w and h else 0


def anchors_in(tokens, columns, top, bottom):
    return tuple(column.key for column in columns if column.key != "cane_label" and any(
        top < token.center[1] < bottom and column.left < token.center[0] < column.right and
        any(character.isdigit() for character in token.text) and
        overlap(token.bbox, (column.left, top, column.right, bottom)) >= .35 for token in tokens))


def baseline_rows(tokens, columns, start):
    content = [token for token in tokens if token.center[1] > start and
               any(column.left < token.center[0] < column.right for column in columns if column.key != "cane_label")]
    if not content:
        return []
    typical = median(token.bbox[3] for token in content)
    bands = []
    # Use local height and a median baseline to absorb imperfect alignment and varying type sizes.
    for token in sorted(content, key=lambda item: item.center[1]):
        y = token.center[1]
        if not bands or abs(y - median(t.center[1] for t in bands[-1])) > .72 * typical:
            bands.append([])
        bands[-1].append(token)
    centers = [median(t.center[1] for t in band) for band in bands]
    edges = [max(start, centers[0] - typical), *[(a + b) / 2 for a, b in zip(centers, centers[1:])],
             min(1, centers[-1] + typical)]
    result = []
    for i, band in enumerate(bands):
        support = anchors_in(band, columns, edges[i], edges[i + 1])
        if len(support) >= 2:
            result.append(Row(edges[i], edges[i + 1], support, False))
    return result


def find_rows(frame, columns, tokens):
    if not columns:
        return [], 0, []
    body = [column for column in columns if column.key != "cane_label"]
    width, height = frame.raster.size
    cooking_left, cooking_right = min(c.left for c in body), max(c.right for c in body)
    pivot = width * (cooking_left + cooking_right) / 2
    head = median(c.header.center[1] for c in columns)
    glyph = median(c.header.bbox[3] for c in columns)
    start = head + .55 * glyph
    usable = [rule for rule in frame.horizontal if rule.span[1] - rule.span[0] >= .34 * width * (cooking_right - cooking_left)
              and rule.span[0] < cooking_right * width and rule.span[1] > cooking_left * width and abs(rule.slope) <= .09]
    cuts = [y / height for y, _ in clusters(usable, pivot, max(3, .006 * height)) if start <= y / height <= 1.005]
    if frame.applied and len(cuts) >= 4:
        pitch = median(b - a for a, b in zip(cuts, cuts[1:]))
        # A short extra rule through an occupied row should not create two
        # half-height cells when its neighbors already define one normal pitch.
        cuts = [edge for i, edge in enumerate(cuts) if i in {0, len(cuts) - 1} or not (
            max(edge - cuts[i - 1], cuts[i + 1] - edge) < .78 * pitch and
            .68 * pitch <= cuts[i + 1] - cuts[i - 1] <= 1.28 * pitch)]
        if cuts[0] > start + pitch:
            cuts.insert(0, max(start, cuts[0] - pitch))
        if 1 - cuts[-1] > .55 * pitch:
            cuts.append(1)
        rows = []
        for a, b in zip(cuts, cuts[1:]):
            support = anchors_in(tokens, columns, a, b)
            if b - a > 1.55 * pitch:
                subset = [t for t in tokens if a < t.center[1] < b]
                rows.extend(baseline_rows(subset, columns, a))
            elif b - a >= .50 * pitch and len(support) >= 2:
                rows.append(Row(a, b, support, True))
        return rows, pitch, cuts
    rows = baseline_rows(tokens, columns, start)
    pitch = median(b.center - a.center for a, b in zip(rows, rows[1:])) if len(rows) > 1 else 0
    return rows, pitch, cuts


def colored_regions(image, column):
    if column is None:
        return []
    width, height = image.size
    strip = np.asarray(image)[:, round(column.left * width):round(column.right * width)]
    if strip.shape[1] < 4:
        return []
    hsv = cv.cvtColor(strip, cv.COLOR_RGB2HSV)
    mask = np.uint8((hsv[:, :, 1] >= 55) & (hsv[:, :, 2] >= 65))
    mask = cv.morphologyEx(mask, cv.MORPH_CLOSE, cv.getStructuringElement(cv.MORPH_RECT, (5, 5)))
    count, _, details, _ = cv.connectedComponentsWithStats(mask, 8)
    colored = []
    for x, y, w, h, area in details[1:count].tolist():
        if w >= .19 * strip.shape[1] and .009 * height <= h <= .42 * height and area >= .37 * w * h:
            colored.append((column.left + x / width, y / height, w / width, h / height))
    return sorted(colored, key=lambda box: box[1])


def block_groups(frame, columns, rows, pitch, cuts):
    if not rows:
        return [], []
    left = next((column for column in columns if column.key == "cane_label"), None)
    colors = colored_regions(frame.raster, left)
    beginnings = {0: ("TABLE_START", None)}
    for box in colors:
        _, top, _, height = box
        inside = [i for i, row in enumerate(rows) if top - .20 * pitch <= row.center <= top + height]
        if inside:
            beginnings[inside[0]] = ("COLOR_STICKY", box)
    rules = []
    if left and frame.applied:
        width, height = frame.raster.size
        pivot = left.right * width
        rules = [rule.at(pivot) / height for rule in frame.horizontal if abs(rule.slope) < .07 and
                 rule.span[0] < (left.left + .62 * (left.right - left.left)) * width and
                 rule.span[1] > pivot + .025 * width]
    for index, (a, b) in enumerate(zip(rows, rows[1:]), 1):
        if index in beginnings or not (pitch > 0 and b.center - a.center > 1.42 * pitch):
            continue
        physical_rule = any(a.center + .28 * pitch < cut < b.center - .20 * pitch for cut in rules)
        empty_grid = frame.applied and b.center - a.center > 2.35 * pitch and sum(a.center < c < b.center for c in cuts) >= 2
        if physical_rule or empty_grid:
            beginnings[index] = ("EXTENDED_RULE" if physical_rule else "RULED_GAP", None)
    starts = sorted(beginnings)
    if len(starts) == 1 and not colors:
        beginnings[0] = ("UNRESOLVED_BOUNDARIES", None)
    groups = [Group(tuple(rows[a:b]), *beginnings[a]) for a, b in zip(starts, starts[1:] + [len(rows)], strict=True)]
    return groups, colors
