"""Offline cell crops and conservative selection of physical-row OCR evidence."""

from dataclasses import dataclass
import re
from time import perf_counter

import cv2 as cv
import numpy as np
from PIL import Image

from ocr_image_enhancement import enhance
from ocr_image_quality import assess
from ocr_lab_images import bounds, point
from ocr_parser import Token, field, normalized
from ocr_table_rows import overlap


CRITICAL = ("hasil_kg", "grade", "pan_number", "jam_turun")
MIN_PAGE_CONFIDENCE = .88
MIN_CROP_CONFIDENCE = .85


@dataclass(frozen=True)
class Cell:
    key: str
    row: int
    box: tuple[float, float, float, float]
    ruled: bool


@dataclass(frozen=True)
class Observation:
    token: Token
    local_box: tuple
    method: str


def value_for(key, text):
    clean = text.strip().upper()
    if key == "hasil_kg" and not re.fullmatch(r"\d{1,4}(?:[,.]\d{1,2})?(?:\s*KG)?", clean):
        return None
    if key == "pan_number" and not re.fullmatch(r"[1-9]\d?", clean):
        return None
    if key == "grade" and not re.fullmatch(r"[A-Z]{1,3}[+-]?", clean):
        return None
    return normalized(key, clean if key == "grade" else text)


def choices(cell, observations, minimum, containment):
    found = {}
    for item in observations:
        token = item.token
        l, t, r, b = cell.box
        x, y, w, h = item.local_box
        if (token.confidence or 0) < minimum or overlap(item.local_box, cell.box) < containment or not (
                l < x + w / 2 < r and t < y + h / 2 < b):
            continue
        if (value := value_for(cell.key, token.text)) is not None:
            found.setdefault(value, []).append(item)
    return found


def resolve(cell, observations, asset):
    page = [item for item in observations if item.method == "page"]
    crop = [item for item in observations if item.method != "page"]
    primary = choices(cell, page, MIN_PAGE_CONFIDENCE, .76 if cell.ruled else .84)
    plausible = choices(cell, page, .72, .65)
    if len(primary) == 1 and len(plausible) == 1 and not crop:
        value, items = next(iter(primary.items()))
        result = field(cell.key, [items[0].token], asset)
        result.update(normalized_value=value, status="READ")
        return result
    alternative = choices(cell, crop, MIN_CROP_CONFIDENCE, .88)
    crop_plausible = choices(cell, crop, .72, .80)
    if len(alternative) == 1 and len(set(plausible) | set(crop_plausible)) == 1:
        value, items = next(iter(alternative.items()))
        methods = {item.method for item in items}
        if "rgb-crop" in methods and (len(methods) >= 2 or value in primary):
            first = next(item for item in items if item.method == "rgb-crop")
            result = field(cell.key, [first.token], asset)
            result.update(normalized_value=value, status="READ")
            return result
    nearby = [item.token for item in observations if overlap(item.local_box, cell.box) >= .35]
    result = field(cell.key, nearby, asset, "ILLEGIBLE")
    if nearby:
        result.update(normalized_value=None, status="AMBIGUOUS")
    if cell.key == "grade":
        choices_by_grade = plausible.keys() | crop_plausible.keys()
        if len(choices_by_grade) > 1:
            result["alternatives"] = [
                {"value": grade, "source": "PADDLE_OCR",
                 "confidence": max(item.token.confidence for item in plausible.get(grade, []) +
                                   crop_plausible.get(grade, []))}
                for grade in sorted(choices_by_grade)
            ]
    return result


def crop_atlas(frame, cells, method, *, scale=1.5, prepare=None):
    width, height = frame.raster.size
    crops = []
    for cell in cells:
        l, t, r, b = cell.box
        x0, y0, x1, y1 = round(l * width), round(t * height), round(r * width), round(b * height)
        # Keep almost all of the physical cell and avoid the divider itself.
        inset_x = min(2, max(0, (x1 - x0) // 22))
        inset_y = min(2, max(0, (y1 - y0) // 22))
        x0, y0, x1, y1 = x0 + inset_x, y0 + inset_y, x1 - inset_x, y1 - inset_y
        if min(x1 - x0, y1 - y0) < 7:
            continue
        region = (x0, y0, x1, y1)
        if prepare is None:
            crop = frame.raster.crop(region)
            if method != "rgb-crop":
                crop = enhance(crop, method, assess(crop)).image
        else:
            crop = prepare(region, method)
        output = (round(crop.width * scale), round(crop.height * scale))
        crops.append((cell, region, crop.resize(output, Image.Resampling.BICUBIC)))
    if not crops:
        return None, []
    tile_w = max(crop.width for _, _, crop in crops) + 22
    tile_h = max(crop.height for _, _, crop in crops) + 22
    columns = min(8, len(crops))
    atlas = Image.new("RGB", (columns * tile_w, ((len(crops) + columns - 1) // columns) * tile_h), "white")
    mapping = []
    for i, (cell, region, crop) in enumerate(crops):
        x, y = i % columns * tile_w + 11, i // columns * tile_h + 11
        atlas.paste(crop, (x, y))
        mapping.append((cell, (x, y, x + crop.width, y + crop.height), region))
    return atlas, mapping


def map_tile(polygon, tiles):
    points = cv.convexHull(np.asarray(polygon, dtype=np.float32))
    area = cv.contourArea(points)
    if area <= 0:
        return None
    supported = []
    for cell, tile, region in tiles:
        l, t, r, b = tile
        edge = np.asarray(((l, t), (r, t), (r, b), (l, b)), dtype=np.float32)
        enclosed, clipped = cv.intersectConvexConvex(points, edge)
        if enclosed >= .03 * area and clipped is not None:
            supported.append((cell, tile, region, enclosed, clipped))
    if len(supported) != 1 or supported[0][3] < .55 * area:
        return None
    cell, (l, t, r, b), (x0, y0, x1, y1), enclosed, clipped = supported[0]
    local = [(x0 + (float(x) - l) * (x1 - x0) / (r - l), y0 + (float(y) - t) * (y1 - y0) / (b - t))
             for x, y in clipped.reshape(-1, 2)]
    return cell, local, enclosed / area


def read_atlas(worker, frame, source_size, cells, method, *, build=crop_atlas):
    started = perf_counter()
    atlas, mapping = build(frame, cells, method)
    enhancement_ms = (perf_counter() - started) * 1000
    inference_started = perf_counter()
    if atlas is None:
        return {}, {"method": method, "cells": 0, "total_ms": 0}, None
    polygons, recognized, timing = worker.run(atlas)
    inference_ms = (perf_counter() - inference_started) * 1000
    found = {}
    trace = []
    for text, confidence, polygon in recognized:
        item = {"text": text, "confidence": confidence, "atlas_polygon": polygon, "cell": None}
        trace.append(item)
        if not (assigned := map_tile(polygon, mapping)):
            continue
        cell, local, fraction = assigned
        local_box = bounds(local, frame.raster.size)
        source_polygon = [point(frame.to_source, x, y) for x, y in local]
        source_box = bounds(source_polygon, source_size)
        if local_box and source_box:
            found.setdefault((cell.row, cell.key), []).append(Observation(Token(text, confidence, source_box), local_box, method))
            item.update(cell=[cell.row, cell.key], local_polygon=local, source_polygon=source_polygon,
                        source_bbox=source_box, tile_overlap=fraction)
    return found, {"method": method, "cells": len(mapping), "atlas_size": atlas.size, "detected": len(polygons),
                   "recognized": len(recognized), "mapped": sum(item["cell"] is not None for item in trace),
                   "raw_atlas_ocr": trace, "native_ms": timing, "enhancement_and_atlas_ms": enhancement_ms,
                   "inference_ms": inference_ms, "total_ms": (perf_counter() - started) * 1000}, atlas
