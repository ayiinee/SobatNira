"""Reference fixtures for the isolated adaptive OCR and review policies."""

from importlib.util import find_spec
from types import SimpleNamespace
import unittest

from PIL import Image

if find_spec("cv2") and find_spec("numpy"):
    from ocr_adaptive_research import PageCache, eligible, enhancement_order, run_crops
    from ocr_cell_recognition import Cell, Observation, crop_atlas, resolve
    from ocr_image_enhancement import enhance
    from ocr_kloter_research import evaluate_vision_advice, identity_proposals
    from ocr_layout_first import detect
    from ocr_parser import Token
    from test_ocr_layout_first import make_sheet


@unittest.skipUnless(find_spec("cv2") and find_spec("numpy"), "Requires local OpenCV lab")
class AdaptiveResearchTests(unittest.TestCase):
    def test_cache_is_exact_and_bounded(self):
        class Worker:
            def __init__(self):
                self.calls = 0

            def run(self, image):
                self.calls += 1
                return image.size, self.calls

        worker = Worker()
        cache = PageCache(worker, capacity=1)
        a = Image.new("RGB", (16, 16), "white")
        b = a.copy()
        b.putpixel((0, 0), (0, 0, 0))
        self.assertEqual(cache.run(a), ((a.size, 1), False))
        self.assertEqual(cache.run(a.copy()), ((a.size, 1), True))
        self.assertEqual(cache.run(b), ((b.size, 2), False))
        self.assertEqual(cache.run(a), ((a.size, 3), False))

    def test_quality_changes_order_and_cached_geometry_keeps_source_coordinates(self):
        self.assertEqual(enhancement_order(SimpleNamespace(candidates=("clahe",)))[0], ("clahe", "adaptive"))
        self.assertEqual(enhancement_order(SimpleNamespace(candidates=("clahe", "illumination")))[0],
                         ("adaptive", "clahe"))
        image, tokens = make_sheet(warped=True)
        layout = detect(image, tokens)
        cell = layout.cells[0, "grade"]
        for method in ("rgb-crop", "adaptive", "clahe"):
            baseline, _ = crop_atlas(layout.frame, [cell], method)
            actual, _ = crop_atlas(layout.frame, [cell], method,
                                   prepare=lambda box, key: (layout.frame.raster.crop(box) if key == "rgb-crop"
                                     else enhance(layout.frame.raster.crop(box), key, None).image))
            self.assertEqual(baseline.tobytes(), actual.tobytes())
        normal, normal_mapping = crop_atlas(layout.frame, [cell], "rgb-crop")
        large, large_mapping = crop_atlas(layout.frame, [cell], "rgb-crop", scale=2)
        self.assertGreater(large.width, normal.width)
        self.assertEqual(normal_mapping[0][2], large_mapping[0][2])

    def test_pruning_only_impossible_agreements_and_keeps_conflict_unread(self):
        cell = Cell("hasil_kg", 0, (.10, .10, .20, .20), True)
        box = (.12, .12, .03, .04)

        def candidate(value, method, confidence=.96):
            return Observation(Token(value, confidence, box), box, method)

        rgb = candidate("27", "rgb-crop")
        self.assertTrue(eligible(cell, [rgb])[0])
        self.assertEqual(eligible(cell, [candidate("27", "rgb-crop", .80)])[1], "NO_STRONG_RGB_ANCHOR")
        disagreement = [candidate("23", "page", .80), rgb]
        self.assertEqual(eligible(cell, disagreement)[1], "CONFLICTING_SPATIAL_EVIDENCE")
        new_agreement = [candidate("27", "adaptive"), candidate("27", "clahe")]
        self.assertEqual(resolve(cell, disagreement + new_agreement, "s")["status"], "AMBIGUOUS")
        self.assertEqual(resolve(cell, [rgb, *new_agreement], "s")["status"], "READ")

    def test_selective_crop_with_no_rgb_anchor_avoids_both_extra_calls(self):
        image, tokens = make_sheet(warped=True)
        layout = detect(image, [token for token in tokens if token.text != "AP"])

        class NoRecognition:
            def run(self, _image):
                return [], [], {}

        retake = SimpleNamespace(candidates=("clahe",), disposition="REVIEW_OR_RETAKE")
        report = run_crops(layout, NoRecognition(), "s", retake, "adaptive")
        self.assertTrue(report["retake"])
        self.assertGreater(report["stages"][0]["cells"], 0)
        self.assertEqual([stage["cells"] for stage in report["stages"][1:]], [0, 0])
        self.assertTrue(all(stage["skipped"] for stage in report["stages"][1:]))

    def test_identity_is_separate_from_physical_groups_and_rejects_cross_column(self):
        image, tokens = make_sheet()
        width, height = image.size

        def add(value, x, y, confidence=.96, width_px=116):
            tokens.append(Token(value, confidence, (x / width, y / height, width_px / width, 8 / height)))

        add("PENGIRIM: NAMA UJI", 115, 196)
        add("NOPOL: AB 1234 XY", 115, 216)
        add("PENGIRIM: PABRIK UJI", 115, 398)
        add("NOPOL: AB 1450 XZ", 240, 422)  # Most of this box is outside the sticky.
        groups = identity_proposals(detect(image, tokens), "identity-fixture")
        self.assertEqual([group["rows"] for group in groups], [3, 3])
        self.assertEqual([group["identity_status"] for group in groups], ["PAIR_FOR_BACKEND_REVIEW", "AMBIGUOUS"])
        self.assertEqual(groups[0]["candidates"]["vehicle_number"][0]["value"], "AB 1234 XY")
        self.assertTrue(groups[0]["candidates"]["supplier_name"][0]["evidence"][0]["bbox"])
        self.assertTrue(all(group["backend_review_required"] for group in groups))
        self.assertEqual(groups[1]["candidates"]["vehicle_number"], [])

    def test_validator_only_refers_to_existing_evidence_and_same_physical_row(self):
        candidates = {"g": {"field": "grade", "row": 1, "evidence": ["g-bbox"]},
                      "h": {"field": "hasil_kg", "row": 1, "evidence": ["h-bbox"]},
                      "h2": {"field": "hasil_kg", "row": 2, "evidence": ["h2-bbox"]}}
        reason = "GRADE_HASIL_CONSISTENCY"
        report = evaluate_vision_advice(candidates, {"reason": reason, "candidate_ids": ["g", "h"]})
        self.assertEqual(report["status"], "REVIEW_ONLY")
        for ids in (["g", "h2"], ["g", "fabricated"], ["g", "g"]):
            self.assertEqual(evaluate_vision_advice(candidates, {"reason": reason, "candidate_ids": ids})["status"],
                             "REJECTED")
        self.assertEqual(evaluate_vision_advice(candidates, {"reason": reason, "candidate_ids": ["g", "h"],
                                                            "value": "hallucinated"})["status"], "REJECTED")

