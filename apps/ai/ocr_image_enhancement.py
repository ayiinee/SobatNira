"""Independent OpenCV image variants for the offline PaddleOCR benchmark."""

from dataclasses import dataclass
from math import ceil, floor, log

import cv2 as cv
import numpy as np
from PIL import Image, ImageOps

from ocr_lab_images import IDENTITY


METHODS = ("rgb", "grayscale", "clahe", "gamma", "adaptive", "otsu", "deskew", "perspective",
           "illumination", "denoise", "sharpen")
ACHROMATIC = {"grayscale", "adaptive", "otsu"}


@dataclass(frozen=True)
class Variant:
    image: Image.Image
    transform: dict
    to_source: tuple = IDENTITY
    applied: bool = True


def geometry(rgb, method, forward, parameters):
    height, width = rgb.shape[:2]
    frame = np.array([(0, 0, 1), (width, 0, 1), (width, height, 1), (0, height, 1)], dtype=float)
    corners = frame @ forward.T
    denominators = corners[:, 2]
    if np.any(denominators * denominators[0] <= 0) or np.min(np.abs(denominators)) < 1e-6:
        return Variant(Image.fromarray(rgb), {**parameters, "skip": "Unbounded homography"}, applied=False)
    projected = corners[:, :2] / denominators[:, None]
    left, top = map(floor, projected.min(axis=0))
    right, bottom = map(ceil, projected.max(axis=0))
    size = (right - left, bottom - top)
    if min(size) <= 0 or size[0] * size[1] > 3 * width * height:
        return Variant(Image.fromarray(rgb), {**parameters, "skip": "Expanded canvas exceeds three source areas"}, applied=False)
    matrix = np.array(((1, 0, -left), (0, 1, -top), (0, 0, 1))) @ forward
    if method == "deskew":
        result = cv.warpAffine(rgb, matrix[:2], size, flags=cv.INTER_LINEAR, borderValue=(255, 255, 255))
    else:
        result = cv.warpPerspective(rgb, matrix, size, flags=cv.INTER_LINEAR, borderValue=(255, 255, 255))
    inverse = tuple(tuple(map(float, row)) for row in np.linalg.inv(matrix))
    return Variant(Image.fromarray(result), {**parameters, "interpolation": "linear", "whole_source_canvas": True}, inverse)


def enhance(image, method, quality, surveyed_quad=None):
    image = image.convert("RGB")
    if method == "rgb":
        return Variant(image, {"mode": "RGB"}, applied=False)
    if method == "contrast-control":
        return Variant(ImageOps.autocontrast(image, cutoff=1), {"method": "Pillow autocontrast", "cutoff": 1})
    rgb = np.asarray(image)
    if method == "deskew":
        angle = quality.tilt_deg
        if angle is None or abs(angle) < 1:
            return Variant(image, {"angle": angle, "skip": "No supported tilt of at least one degree"}, applied=False)
        affine = cv.getRotationMatrix2D((image.width / 2, image.height / 2), angle, 1)
        return geometry(rgb, method, np.vstack((affine, (0, 0, 1))), {"angle": angle})
    if method == "perspective":
        quad = surveyed_quad if surveyed_quad is not None else quality.page_quad
        if quad is None or (surveyed_quad is None and quality.perspective_score < .07):
            return Variant(image, {"skip": "No supported page perspective"}, applied=False)
        source = np.asarray(quad, dtype=np.float32)
        left, right = source[[0, 3], 0].mean(), source[[1, 2], 0].mean()
        top, bottom = source[[0, 1], 1].mean(), source[[2, 3], 1].mean()
        target = np.asarray(((left, top), (right, top), (right, bottom), (left, bottom)), dtype=np.float32)
        forward = cv.getPerspectiveTransform(source, target)
        return geometry(rgb, method, forward, {"quad": quad, "target": target.tolist(),
                                               "quad_origin": "surveyed" if surveyed_quad is not None else "automatic"})
    if method in ACHROMATIC:
        gray = cv.cvtColor(rgb, cv.COLOR_RGB2GRAY)
        if method == "adaptive":
            result = cv.adaptiveThreshold(gray, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY, 31, 13)
            return Variant(Image.fromarray(result).convert("RGB"), {"window": 31, "C": 13, "statistic": "Gaussian"})
        if method == "otsu":
            threshold, result = cv.threshold(gray, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU)
            return Variant(Image.fromarray(result).convert("RGB"), {"threshold": threshold})
        return Variant(Image.fromarray(gray).convert("RGB"), {"conversion": "OpenCV RGB2GRAY"})

    lab = cv.cvtColor(rgb, cv.COLOR_RGB2LAB)
    luminance = lab[:, :, 0]
    if method == "clahe":
        result = cv.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(luminance)
        parameters = {"clip": 2.0, "tiles": [8, 8]}
    elif method == "gamma":
        background = min(.98, max(.1, quality.background_median / 255))
        gamma = min(1.35, max(.65, log(.83) / log(background)))
        lookup = np.uint8(np.round(255 * (np.arange(256) / 255) ** gamma))
        result = cv.LUT(luminance, lookup)
        parameters = {"gamma": gamma, "target_background": .83, "bounds": [.65, 1.35]}
    elif method == "illumination":
        radius = max(7, min(65, round(min(image.size) * .045))) | 1
        background = cv.morphologyEx(luminance, cv.MORPH_CLOSE, cv.getStructuringElement(cv.MORPH_ELLIPSE, (radius, radius)))
        background = cv.GaussianBlur(background, (0, 0), radius / 5)
        gain = np.clip(np.median(background) / np.maximum(background, 1), .65, 1.55)
        result = np.uint8(np.round(np.clip(luminance * gain, 0, 255)))
        parameters = {"kernel_size": radius, "sigma": radius / 5, "gain_bounds": [.65, 1.55]}
    elif method == "denoise":
        result = cv.fastNlMeansDenoising(luminance, None, 3, 7, 21)
        parameters = {"h": 3, "template_window": 7, "search_window": 21}
    elif method == "sharpen":
        smoothed = cv.GaussianBlur(luminance, (0, 0), .8)
        result = cv.addWeighted(luminance, 1.35, smoothed, -.35, 0)
        parameters = {"amount": .35, "sigma": .8}
    else:
        raise ValueError(f"Unknown enhancement {method}")
    lab[:, :, 0] = result
    return Variant(Image.fromarray(cv.cvtColor(lab, cv.COLOR_LAB2RGB)), {**parameters, "channel": "LAB L"})
