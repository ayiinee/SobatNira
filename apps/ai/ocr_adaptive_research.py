"""Image-quality-driven, local OCR experiments for PR-03E."""

from collections import OrderedDict
from functools import partial
from hashlib import sha256

from ocr_cell_recognition import (CRITICAL, MIN_CROP_CONFIDENCE, choices, crop_atlas,
                                  read_atlas, resolve)
from ocr_image_enhancement import enhance


class PageCache:
    """Ephemeral LRU for raw inference from one fixed worker configuration."""

    def __init__(self, worker, capacity=8):
        if capacity < 1:
            raise ValueError("Page cache needs a positive capacity")
        self.worker = worker
        self.capacity = capacity
        self.pages = OrderedDict()

    def clear(self):
        self.pages.clear()

    def run(self, raster, *, scope=None, identity=None):
        key = (scope, identity, raster.mode, raster.size, sha256(raster.tobytes()).digest())
        hit = key in self.pages
        if not hit:
            self.pages[key] = self.worker.run(raster)
            if len(self.pages) > self.capacity:
                self.pages.popitem(last=False)
        self.pages.move_to_end(key)
        return self.pages[key], hit


def enhancement_order(quality):
    if "illumination" in quality.candidates or "gamma" in quality.candidates:
        return ("adaptive", "clahe"), "uneven illumination or dark background"
    if "clahe" in quality.candidates:
        return ("clahe", "adaptive"), "low contrast with comparatively even light"
    return ("adaptive", "clahe"), "RGB first, retain both targeted fallback options"


def eligible(cell, observations):
    # The PR-03D resolver requires a strong RGB crop and agreement. Later
    # observations can neither manufacture that anchor nor remove a conflict.
    rgb = [item for item in observations if item.method == "rgb-crop"]
    strong = choices(cell, rgb, MIN_CROP_CONFIDENCE, .88)
    if not strong:
        return False, "NO_STRONG_RGB_ANCHOR"
    page = [item for item in observations if item.method == "page"]
    crops = [item for item in observations if item.method != "page"]
    existing = set(choices(cell, page, .72, .65)) | set(choices(cell, crops, .72, .80))
    if len(existing) != 1:
        return False, "CONFLICTING_SPATIAL_EVIDENCE"
    return True, "RGB_ANCHOR_NEEDS_CORROBORATION"


def reuse_rasters(frame):
    rasters = {}

    def prepare(region, method):
        if region not in rasters:
            rasters[region] = frame.raster.crop(region)
        rgb = rasters[region]
        return rgb if method == "rgb-crop" else enhance(rgb, method, None).image

    return prepare


def run_crops(layout, worker, asset, quality, policy, *, scale=1.5, folder=None):
    if policy not in {"pr03d", "adaptive", "fixed-reuse"}:
        raise ValueError(f"Unknown crop policy {policy}")
    order, reason = enhancement_order(quality)
    selective = policy == "adaptive"
    if not selective:
        order, reason = ("adaptive", "clahe"), "fixed PR-03D sequence"
    report = {"policy": policy, "reason": reason, "scale": scale, "order": ["rgb-crop", *order],
              "stages": [], "retake": quality.disposition == "REVIEW_OR_RETAKE"}
    if not layout.frame.applied:
        report["skip"] = "NO_STABLE_GRID"
        return report
    prepare = reuse_rasters(layout.frame) if policy != "pr03d" else None
    build = partial(crop_atlas, scale=scale, prepare=prepare)
    for method in report["order"]:
        cells, skipped = [], []
        for key, cell in layout.cells.items():
            if cell.key not in CRITICAL or not cell.ruled:
                continue
            observations = layout.observations[key]
            if resolve(cell, observations, asset)["status"] == "READ":
                continue
            if selective and method != "rgb-crop":
                keep, why = eligible(cell, observations)
                if not keep:
                    skipped.append({"cell": list(key), "reason": why})
                    continue
            cells.append(cell)
        if cells:
            candidates, metrics, atlas = read_atlas(worker, layout.frame, layout.source_size, cells, method, build=build)
            for key, observations in candidates.items():
                layout.observations[key].extend(observations)
            if atlas is not None and folder:
                atlas.save(folder / f"{method}-atlas.png")
        else:
            metrics = {"method": method, "cells": 0, "total_ms": 0, "enhancement_and_atlas_ms": 0,
                       "inference_ms": 0, "raw_atlas_ocr": []}
        report["stages"].append({**metrics, "skipped": skipped, "scheduled": [[c.row, c.key] for c in cells]})
    return report
