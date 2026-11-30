"""Local image measurements and candidate selection for offline OCR research."""

from dataclasses import asdict, dataclass
from math import atan2, degrees

import cv2 as cv
import numpy as np


@dataclass(frozen=True)
class ImageQuality:
    size: tuple[int, int]
    blur_variance: float
    dark_fraction: float
    bright_fraction: float
    contrast_p95_p05: float
    background_median: float
    illumination_spread: float
    shadow_tile_fraction: float
    tilt_deg: float | None
    tilt_support: int
    perspective_score: float | None
    page_quad: tuple | None
    candidates: tuple[str, ...]
    disposition: str
    reasons: tuple[str, ...]

    def record(self):
        return asdict(self)


def near_horizontal(gray):
    edges = cv.Canny(gray, 55, 150)
    lines = cv.HoughLinesP(edges, 1, np.pi / 360, threshold=42,
                           minLineLength=max(28, gray.shape[1] // 9), maxLineGap=10)
    if lines is None:
        return None, 0
    angles = [degrees(atan2(float(y2 - y1), float(x2 - x1))) for x1, y1, x2, y2 in lines[:, 0] if x2 > x1]
    angles = np.array([angle for angle in angles if abs(angle) <= 15])
    if not len(angles):
        return None, 0
    inliers = angles[abs(angles - np.median(angles)) <= 2]
    if len(inliers) < 4 or len(inliers) < .6 * len(angles):
        return None, len(inliers)
    return float(np.median(inliers)), len(inliers)


def page_geometry(gray):
    height, width = gray.shape
    border = np.concatenate((gray[0], gray[-1], gray[:, 0], gray[:, -1]))
    low, high = np.median(border), np.percentile(gray, 78)
    if high - low < 12:
        return None, None
    mask = ((gray > (low + high) / 2) * 255).astype(np.uint8)
    contours, _ = cv.findContours(mask, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
    for contour in sorted(contours, key=cv.contourArea, reverse=True)[:3]:
        if not .40 <= cv.contourArea(contour) / (height * width) <= .94:
            continue
        polygon = cv.approxPolyDP(contour, .02 * cv.arcLength(contour, True), True)
        if len(polygon) != 4 or not cv.isContourConvex(polygon):
            continue
        quad = polygon.reshape(4, 2)
        sums = quad.sum(axis=1)
        differences = np.diff(quad, axis=1).ravel()
        order = (sums.argmin(), differences.argmin(), sums.argmax(), differences.argmax())
        if len(set(order)) != 4:
            continue
        a, b, c, d = quad[list(order)]
        widths = np.linalg.norm(a - b), np.linalg.norm(d - c)
        heights = np.linalg.norm(a - d), np.linalg.norm(b - c)
        if min(*widths, *heights) < .20 * min(height, width):
            continue
        skew = max(1 - min(widths) / max(widths), 1 - min(heights) / max(heights))
        return tuple(tuple(map(int, corner)) for corner in (a, b, c, d)), float(skew)
    return None, None


def assess(image):
    gray = cv.cvtColor(np.asarray(image.convert("RGB")), cv.COLOR_RGB2GRAY)
    # Tile percentiles estimate background illumination while discounting dark ink.
    tiles = [part for band in np.array_split(gray, min(8, image.height), axis=0)
             for part in np.array_split(band, min(8, image.width), axis=1)]
    background = np.array([np.percentile(tile, 80) for tile in tiles])
    light, dark = np.percentile(background, (90, 10))
    median_background = float(np.median(background))
    lo, hi = np.percentile(gray, (5, 95))
    focus = float(cv.Laplacian(gray, cv.CV_64F).var())
    dark_fraction = float(np.mean(gray <= 35))
    bright_fraction = float(np.mean(gray >= 250))
    contrast = float(hi - lo)
    spread = float(light - dark)
    shadow = float(np.mean(background < light - 35))
    tilt, tilt_support = near_horizontal(gray)
    quad, perspective = page_geometry(gray)

    candidates = []
    reasons = []
    # A wide, short table can still have adequate sampling of its printed cells.
    if min(image.size) < 480 and image.width * image.height < 300_000:
        reasons.append("Low resolution")
    if focus < 22:
        reasons.append("Low edge sharpness")
    elif focus < 90:
        candidates.append("sharpen")
    if dark_fraction > .55 or median_background < 100:
        reasons.append("Severe underexposure")
    if bright_fraction > .97 or contrast < 15:
        reasons.append("Little usable tonal variation")
    if contrast < 115:
        candidates.append("clahe")
    if median_background < 205:
        candidates.append("gamma")
    if spread > 42 or shadow > .20:
        candidates.append("illumination")
    if tilt is not None and abs(tilt) >= 1:
        candidates.append("deskew")
    if perspective is not None and perspective >= .07:
        candidates.append("perspective")
    # Quality rules are screening heuristics. A review flag survives every variant.
    return ImageQuality(image.size, focus, dark_fraction, bright_fraction, contrast, median_background,
                        spread, shadow, tilt, tilt_support, perspective, quad, tuple(candidates),
                        "REVIEW_OR_RETAKE" if reasons else "ASSESS_OCR", tuple(reasons))
