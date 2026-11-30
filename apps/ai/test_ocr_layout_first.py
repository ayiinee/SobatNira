"""Synthetic stress checks for the layout-first research path."""

from dataclasses import replace
from importlib.util import find_spec
import unittest

from PIL import Image, ImageDraw, ImageFont

if find_spec("cv2") and find_spec("numpy"):
    import cv2 as cv
    import numpy as np

    from ocr_cell_recognition import Cell, Observation, map_tile, resolve
    from ocr_layout_first import detect, output_geometry, structure
    from ocr_table_geometry import project_box
    from ocr_parser import Token


def make_sheet(ruling="full", colored=True, warped=False, markers=("LOT-1", "LOT-4"),
               first_grade="AP"):
    size = (1020, 800)
    image = Image.new("RGB", size, "#535858" if warped else "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=20)
    draw.rectangle((36, 42, 986, 737), fill="#fcfaf5")
    edges = (79, 267, 338, 414, 505, 592, 691, 775, 930)
    centers = [(a + b) // 2 for a, b in zip(edges, edges[1:])]
    ycuts = (104, 182, 239, 307, 372, 454, 519, 586)
    if ruling != "none":
        for x in edges:
            draw.line((x, 105, x, 586), fill="#322f28", width=2)
        for y in ycuts:
            spans = ((edges[0], edges[-1]),) if ruling == "full" else ((edges[0], 522), (548, edges[-1]))
            for left, right in spans:
                draw.line((left, y, right, y), fill="#322f28", width=2)
    tokens = []

    def text(value, x, y, pixel_size=20):
        face = font if pixel_size == 20 else ImageFont.load_default(size=pixel_size)
        length = face.getlength(value)
        left = x - length / 2
        draw.text((left, y - 10), value, font=face, fill="#191a18")
        l, t, r, b = draw.textbbox((left, y - 10), value, font=face)
        tokens.append(Token(value, .98, (l / size[0], t / size[1], (r - l) / size[0], (b - t) / size[1])))

    for name, x, y in zip(("TEBU", "WAJAN", "BRIX", "ISI", "GAMPING", "GRADE", "HASIL", "JAM TURUN"), centers,
                          (138, 151, 142, 133, 139, 145, 125, 134), strict=True):
        text(name, x, y)
    for index, (top, bottom) in enumerate(zip(ycuts[1:], ycuts[2:])):
        y = (top + bottom) // 2
        if colored and index in {0, 3}:
            draw.rectangle((104, y - 20, 245, y + 23), fill="#f2d678" if index == 0 else "#85d4b3")
            text(markers[0 if index == 0 else 1], centers[0], y)
        for column, value in enumerate(("1", "18", "115", "2", first_grade if index == 0 else "AP",
                                        str(21 + index), f"{8 + index:02d}:10"), 1):
            text(value, centers[column], y + 2 * (column % 3), 16 if column % 2 else 24)
    if warped:
        matrix = cv.getPerspectiveTransform(np.float32(((0, 0), (1020, 0), (1020, 800), (0, 800))),
                                            np.float32(((28, 25), (962, 5), (1008, 771), (15, 798))))
        array = cv.warpPerspective(np.asarray(image), matrix, size, borderValue=(60, 60, 60))
        image = Image.fromarray(array)
        tokens = [Token(t.text, t.confidence, project_box(t.bbox, matrix, size, size)) for t in tokens]
    return image, tokens


@unittest.skipUnless(find_spec("cv2") and find_spec("numpy"), "OpenCV comes with the Paddle offline lab")
class LayoutFirstTests(unittest.TestCase):
    def test_source_cell_proof_uses_observed_rules_after_perspective_and_rotation(self):
        for angle in (None, 2):
            with self.subTest(angle=angle):
                image, tokens = make_sheet(warped=angle is None)
                if angle is not None:
                    matrix = np.vstack((cv.getRotationMatrix2D((image.width / 2, image.height / 2), angle, 1), (0, 0, 1)))
                    image = Image.fromarray(cv.warpPerspective(np.asarray(image), matrix, image.size))
                    tokens = [Token(t.text, t.confidence, project_box(t.bbox, matrix, image.size, image.size))
                              for t in tokens]
                layout = detect(image, tokens)
                proof = output_geometry(layout)
                bounded = [row for block in proof for row in block if row]
                self.assertTrue(layout.frame.applied)
                self.assertGreaterEqual(len(bounded), 1)
                self.assertTrue(any(abs(row["grade"][0][1] - row["grade"][1][1]) > .001 for row in bounded))
                for row in bounded:
                    self.assertEqual(row["coordinate_space"], "ORIGINAL_IMAGE_NORMALIZED")
                    self.assertTrue(all(0 < v < 1 for key in ("grade", "hasil_kg") for p in row[key] for v in p))

    def test_missing_boundary_and_clipped_source_abstain(self):
        image, tokens = make_sheet()
        layout = detect(image, tokens)
        self.assertTrue(all(row for block in output_geometry(layout) for row in block))
        row = layout.rows[0]
        height, width = layout.frame.raster.height, layout.frame.raster.width
        pivot = width * (min(c.left for c in layout.columns if c.key != "cane_label") +
                         max(c.right for c in layout.columns if c.key != "cane_label")) / 2
        remaining = tuple(rule for rule in layout.frame.horizontal
                          if abs(rule.at(pivot) - row.top * height) > max(3, .006 * height))
        self.assertIsNone(output_geometry(replace(layout, frame=replace(layout.frame, horizontal=remaining)))[0][0])
        cropped = replace(layout, source_size=(round(image.width * .65), image.height))
        self.assertIsNone(output_geometry(cropped)[0][0])

    def test_full_broken_and_unruled_forms_preserve_staggered_headers_and_reused_pans(self):
        for ruling, warped in (("full", True), ("broken", False), ("none", False)):
            with self.subTest(ruling=ruling):
                image, tokens = make_sheet(ruling, warped=warped)
                layout = detect(image, tokens)
                note = structure(layout, "synthetic")
                self.assertIsNotNone(note)
                if warped:
                    self.assertTrue(layout.frame.applied)
                self.assertEqual(set(column.key for column in layout.columns), {
                    "cane_label", "pan_number", "brix", "isi_kg", "gamping", "grade", "hasil_kg", "jam_turun"})
                self.assertEqual([len(block["batches"]) for block in note["cane_blocks"]], [3, 3])
                self.assertEqual([batch["output"]["hasil_kg"]["normalized_value"] for block in note["cane_blocks"]
                                  for batch in block["batches"]], [21, 22, 23, 24, 25, 26])

    def test_unknown_group_identity_and_competing_header_text(self):
        image, tokens = make_sheet("none", colored=False)
        token = next(t for t in tokens if t.text == "HASIL")
        duplicate = Token(token.text, .97, (token.bbox[0] + .028, *token.bbox[1:]))
        layout = detect(image, [*tokens, duplicate])
        note = structure(layout, "synthetic")
        self.assertIn("hasil_kg", layout.diagnostics["ambiguous_headers"])
        self.assertEqual(note["cane_blocks"][0]["cane_label"]["status"], "AMBIGUOUS")
        self.assertEqual(len(note["cane_blocks"]), 1)
        self.assertNotEqual(note["cane_blocks"][0]["batches"][0]["output"]["hasil_kg"]["status"], "READ")

    def test_detector_padding_can_be_clipped_but_cannot_cross_tiles(self):
        a = Cell("hasil_kg", 0, (0, 0, .3, .3), True)
        b = Cell("hasil_kg", 1, (0, .3, .3, .6), True)
        mapping = [(a, (10, 10, 50, 40), (20, 20, 60, 50)), (b, (70, 10, 110, 40), (20, 55, 60, 85))]
        padded = [(8, 8), (47, 8), (47, 36), (8, 36)]
        mapped = map_tile(padded, mapping)
        self.assertEqual(mapped[0], a)
        self.assertTrue(all(20 <= x <= 60 and 20 <= y <= 50 for x, y in mapped[1]))
        self.assertIsNone(map_tile([(12, 11), (102, 11), (102, 36), (12, 36)], mapping))

    def test_competing_valid_values_require_abstention(self):
        cell = Cell("hasil_kg", 0, (.5, .1, .7, .3), True)
        box = (.52, .12, .06, .07)
        findings = [Observation(Token("230", .99, box), box, "rgb-crop"),
                    Observation(Token("230", .97, box), box, "adaptive"),
                    Observation(Token("239", .86, box), box, "clahe")]
        self.assertEqual(resolve(cell, findings, "source")["status"], "AMBIGUOUS")
        self.assertEqual(resolve(cell, findings[:1], "source")["status"], "AMBIGUOUS")
        result = resolve(cell, findings[:2], "source")
        self.assertEqual((result["status"], result["normalized_value"]), ("READ", 230))
        self.assertEqual(resolve(cell, [Observation(Token("23013.20", .99, box), box, "page")], "source")["status"], "AMBIGUOUS")

    def test_competing_grades_are_retained_as_unselected_alternatives(self):
        cell = Cell("grade", 0, (.5, .1, .7, .3), True)
        box = (.52, .12, .06, .07)
        candidates = [Observation(Token(value, .92, box), box, method)
                      for value, method in (("BP", "page"), ("AP", "rgb-crop"))]
        result = resolve(cell, candidates, "source")
        self.assertIsNone(result["normalized_value"])
        self.assertEqual(result["status"], "AMBIGUOUS")
        self.assertEqual([item["value"] for item in result["alternatives"]], ["AP", "BP"])
        self.assertEqual(len(result["evidence"]), 2)
