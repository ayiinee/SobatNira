"""Physical rules and reversible table coordinates for the offline layout study."""

from dataclasses import dataclass
from math import atan, degrees, hypot
from statistics import median

import cv2 as cv
import numpy as np
from PIL import Image

from ocr_image_quality import page_geometry
from ocr_lab_images import IDENTITY, bounds, point


@dataclass(frozen=True)
class Rule:
    axis: str
    start: tuple[float, float]
    end: tuple[float, float]

    @property
    def span(self):
        dimension = self.axis == "v"
        return tuple(sorted((self.start[dimension], self.end[dimension])))

    @property
    def length(self):
        return hypot(self.end[0] - self.start[0], self.end[1] - self.start[1])

    @property
    def slope(self):
        along = self.axis == "v"
        return (self.end[not along] - self.start[not along]) / (self.end[along] - self.start[along])

    def at(self, location):
        along = self.axis == "v"
        return self.start[not along] + self.slope * (location - self.start[along])


@dataclass(frozen=True)
class Frame:
    raster: Image.Image
    from_source: tuple
    to_source: tuple
    table_quad: tuple | None
    page_quad: tuple | None
    applied: bool
    reason: str
    horizontal: tuple[Rule, ...]
    vertical: tuple[Rule, ...]
    tilt: float | None


def line_segments(gray, size):
    width, height = size
    scale = min(width, height)
    edges = cv.Canny(gray, 38, 105)
    lines = cv.HoughLinesP(edges, 1, np.pi / 720, 42, minLineLength=max(28, round(scale * .18)),
                           maxLineGap=max(6, round(scale * .027)))
    horizontal, vertical = [], []
    if lines is not None:
        for x1, y1, x2, y2 in lines[:, 0].tolist():
            dx, dy = abs(x2 - x1), abs(y2 - y1)
            if dx > 0 and dx >= 5 * dy:
                horizontal.append(Rule("h", (x1, y1), (x2, y2)))
            if dy > 0 and dy >= 5 * dx:
                vertical.append(Rule("v", (x1, y1), (x2, y2)))
    return horizontal, vertical


def clusters(rules, pivot, tolerance):
    groups = []
    for rule in sorted(rules, key=lambda item: item.at(pivot)):
        if not groups or rule.at(pivot) - median(item.at(pivot) for item in groups[-1]) > tolerance:
            groups.append([])
        groups[-1].append(rule)
    return [(median(item.at(pivot) for item in group), group) for group in groups]


def intersection(horizontal, vertical):
    y = (horizontal.at(0) + horizontal.slope * vertical.at(0)) / (1 - horizontal.slope * vertical.slope)
    return vertical.at(y), y


def grid_quad(image, horizontal, vertical, headers):
    if len(headers) < 4:
        return None
    width, height = image.size
    header_x = [token.center[0] * width for token in headers]
    header_y = median(token.center[1] * height for token in headers)
    left, right = min(header_x), max(header_x)
    body_width = right - left
    pivot = (left + right) / 2
    tall = [rule for rule in vertical if rule.length >= .10 * height and abs(rule.slope) <= .055]
    rails = [(x, group) for x, group in clusters(tall, header_y, max(3, .005 * width))
             if sum(rule.length for rule in group) >= .25 * height and min(rule.span[0] for rule in group) <= header_y + .4 * height]
    left_rails = [group for x, group in rails if 0 < left - x < .55 * body_width]
    right_rails = [group for x, group in rails if 0 < x - right < .23 * body_width]
    if not left_rails or not right_rails or sum(left < x < right for x, _ in rails) < 3:
        return None
    l, r = (max(items, key=lambda rule: rule.length) for items in (left_rails[-1], right_rails[0]))
    usable = [rule for rule in horizontal if rule.length >= .26 * body_width and rule.span[1] > pivot and rule.span[0] < right]
    height_scale = median(token.bbox[3] * height for token in headers)
    tops = [rule for rule in usable if .2 * height_scale <= header_y - rule.at(pivot) <= 3.5 * height_scale]
    last_supported = median(max(rule.span[1] for rule in group) for x, group in rails if left < x <= r.at(header_y))
    bottoms = [rule for rule in usable if header_y + .25 * height < rule.at(pivot) <= last_supported + .09 * height]
    if not tops or not bottoms or len(clusters(usable, pivot, .005 * height)) < 6:
        return None
    top = max(tops, key=lambda rule: (rule.length, rule.at(pivot)))
    # Merge near-duplicate edge detections before taking the last table rule.
    bottom = max(clusters(bottoms, pivot, .007 * height)[-1][1], key=lambda rule: rule.length)
    quad = tuple(intersection(row, rail) for row, rail in ((top, l), (top, r), (bottom, r), (bottom, l)))
    if not all(-.015 * width <= x <= 1.015 * width and 0 <= y <= height for x, y in quad):
        return None
    if not cv.isContourConvex(np.asarray(quad, dtype=np.float32)):
        return None
    return quad


def local_frame(image, headers):
    gray = cv.cvtColor(np.asarray(image), cv.COLOR_RGB2GRAY)
    page, _ = page_geometry(gray)
    horizontal, vertical = line_segments(gray, image.size)
    quad = grid_quad(image, horizontal, vertical, headers)
    tilt = degrees(atan(median(rule.slope for rule in horizontal))) if horizontal else None
    identity = Frame(image, IDENTITY, IDENTITY, quad, page, False, "No supported grid homography",
                     tuple(horizontal), tuple(vertical), tilt)
    if not quad:
        return identity
    source = np.asarray(quad, dtype=np.float32)
    width = round(np.mean(np.linalg.norm(source[[1, 2]] - source[[0, 3]], axis=1)))
    height = round(np.mean(np.linalg.norm(source[[3, 2]] - source[[0, 1]], axis=1)))
    if width < 64 or height < 64:
        return identity
    target = np.asarray(((0, 0), (width - 1, 0), (width - 1, height - 1), (0, height - 1)), dtype=np.float32)
    forward = cv.getPerspectiveTransform(source, target)
    inverse = cv.getPerspectiveTransform(target, source)
    midpoint = np.array([[*xy, 1] for xy in quad]) @ forward[2]
    if min(midpoint) <= 0 <= max(midpoint) or np.linalg.cond(forward) > 1e6:
        return identity
    raster = Image.fromarray(cv.warpPerspective(np.asarray(image), forward, (width, height), borderValue=(255,) * 3))

    def projected(rules):
        return tuple(Rule(rule.axis, point(forward, *rule.start), point(forward, *rule.end)) for rule in rules)

    return Frame(raster, tuple(map(tuple, forward)), tuple(map(tuple, inverse)), quad, page, True,
                 "Intersecting horizontal and vertical table rules", projected(horizontal), projected(vertical), tilt)


def project_box(box, matrix, source_size, target_size):
    x, y, w, h = box
    return bounds([point(matrix, a * source_size[0], b * source_size[1]) for a, b in
                   ((x, y), (x + w, y), (x + w, y + h), (x, y + h))], target_size)
