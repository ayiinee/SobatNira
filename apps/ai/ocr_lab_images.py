"""Geometry helpers for mapping OCR boxes to the source image."""

from math import isfinite


IDENTITY = ((1, 0, 0), (0, 1, 0), (0, 0, 1))


def point(matrix, x, y):
    a, b, c = (sum(v * p for v, p in zip(row, (x, y, 1), strict=True)) for row in matrix)
    if not isfinite(c) or abs(c) < 1e-12:
        raise ValueError("Invalid homogeneous source coordinate")
    return a / c, b / c


def bounds(points, size):
    width, height = size
    xs, ys = zip(*points, strict=True)
    left, right = max(0, min(xs)), min(width, max(xs))
    top, bottom = max(0, min(ys)), min(height, max(ys))
    if not all(map(isfinite, (left, right, top, bottom))) or left >= right or top >= bottom:
        return None
    return left / width, top / height, (right - left) / width, (bottom - top) / height
