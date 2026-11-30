"""Resolve staggered header labels against the physical table columns."""

from dataclasses import dataclass
from statistics import median

from ocr_parser import COOKING_HEADERS, Token, label, table_columns
from ocr_table_geometry import clusters, project_box


ALIASES = {"WAIAN": "pan_number", "1SI": "isi_kg", "IS1": "isi_kg", "CAMPING": "gamping"}


@dataclass(frozen=True)
class Column:
    key: str
    header: Token
    left: float
    right: float
    ruled: bool


def merged_token(first, second):
    x, y = min(first.bbox[0], second.bbox[0]), min(first.bbox[1], second.bbox[1])
    r = max(first.bbox[0] + first.bbox[2], second.bbox[0] + second.bbox[2])
    b = max(first.bbox[1] + first.bbox[3], second.bbox[1] + second.bbox[3])
    return Token("JAM TURUN", min(first.confidence or 0, second.confidence or 0), (x, y, r - x, b - y))


def headers(tokens):
    anchors = [token for token in tokens if label(token.text) in {"WAJAN", "WAIAN"}]
    if not anchors:
        anchors = [column.token for token in tokens for column in table_columns([token]) if column.key == "pan_number"]
    candidates = []
    for anchor in anchors:
        scale = median(token.bbox[3] for token in tokens if token.bbox[3] > 0)
        nearby = [token for token in tokens if abs(token.center[1] - anchor.center[1]) <= max(2.4 * scale, 1.5 * anchor.bbox[3])]
        labels = {}
        for token in nearby:
            for item in table_columns([token]):
                key = item.key or ALIASES.get(label(token.text))
                if key:
                    # Preserve the actual OCR box for evidence. A split header's
                    # independent x anchor comes from the recognized word offsets.
                    labels.setdefault(key, []).append((item.center_x, token))
        jam_pairs = [(a, b) for a in nearby for b in nearby if label(a.text) == "JAM" and label(b.text) == "TURUN"
                     and abs(a.center[0] - b.center[0]) <= .025 and abs(a.center[1] - b.center[1]) <= 2.5 * scale]
        if "jam_turun" not in labels and len(jam_pairs) == 1:
            time = merged_token(*jam_pairs[0])
            labels["jam_turun"] = [(time.center[0], time)]
        unique = {key: items[0] for key, items in labels.items() if len(items) == 1}
        if not COOKING_HEADERS <= unique.keys() or not {"hasil_kg", "grade"} & labels.keys():
            continue
        if any(unique[a][0] >= unique[b][0] for a, b in (("cane_label", "pan_number"), ("pan_number", "isi_kg"),
                                                         ("isi_kg", "gamping"), ("gamping", "hasil_kg"), ("gamping", "grade"))
               if a in unique and b in unique):
            continue
        candidates.append((unique, sorted(set(labels) - set(unique))))
    if not candidates:
        return {}, []
    return max(candidates, key=lambda item: len(item[0]))


def local_tokens(tokens, frame, size):
    result = []
    for token in tokens:
        if box := project_box(token.bbox, frame.from_source, size, frame.raster.size):
            result.append(Token(token.text, token.confidence, box))
    return result


def fit_columns(header, frame):
    width, height = frame.raster.size
    pivot = .5 * height
    usable = [rule for rule in frame.vertical if rule.span[1] - rule.span[0] >= .12 * height and abs(rule.slope) <= .065 and
              -.04 * width <= rule.at(pivot) <= 1.04 * width]
    rails = [x / width for x, group in clusters(usable, pivot, max(3, .009 * width))
             if max(rule.span[1] for rule in group) - min(rule.span[0] for rule in group) >= .30 * height]
    fitted = []
    entries = sorted(((x, key, token) for key, (x, token) in header.items()), key=lambda item: item[0])
    for i, (x, key, token) in enumerate(entries):
        previous = entries[i - 1][0] if i else max(0, x - 1.7 * max(token.bbox[2], entries[1][0] - x))
        following = entries[i + 1][0] if i + 1 < len(entries) else min(1, x + max(token.bbox[2], x - previous))
        left = max((edge for edge in rails if previous < edge < x), default=None)
        right = min((edge for edge in rails if x < edge < following), default=None)
        ruled = left is not None and right is not None and right - left >= .012
        left = left if left is not None else (0 if i == 0 else (previous + x) / 2)
        right = right if right is not None else (1 if i == len(entries) - 1 else (following + x) / 2)
        fitted.append(Column(key, token, float(max(0, left)), float(min(1, right)), bool(ruled)))
    return fitted
