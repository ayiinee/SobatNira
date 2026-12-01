import importlib.util
import unittest

if importlib.util.find_spec("numpy") is None or importlib.util.find_spec("cv2") is None:
    raise unittest.SkipTest("Lab tests need the OCR extra: uv run --locked --extra paddle")

from dataclasses import replace
from contextlib import redirect_stderr
from io import StringIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch
import unittest

import numpy as np
from PIL import Image, ImageDraw

from ocr_image_quality import assess
from ocr_lab_images import point
from pr05c_lab import METHODS, benchmark, digest, layout_evaluation, main, project_ocr, quality_report, recipe


class Reader:
    def cache_identity(self):
        return ("unit-test",)

    def run(self, _):
        return [], [], {}


class LabTests(unittest.TestCase):
    def setUp(self):
        self.original = Image.new("RGB", (240, 160), "white")
        draw = ImageDraw.Draw(self.original)
        draw.rectangle((15, 22, 74, 55), fill="#f2d678")
        draw.line((0, 45, 180, 52), fill="black", width=2)
        self.quality = assess(self.original)

    def test_methods_never_mutate_original_and_color_metrics(self):
        source = self.original.tobytes()
        for method in METHODS:
            with self.subTest(method=method):
                version = recipe(self.original, method, self.quality)
                self.assertEqual(self.original.tobytes(), source)
                self.assertEqual(version.image.mode, "RGB")
        self.assertGreater(quality_report(self.original, self.quality)["color_fraction"], 0)

    def test_inverse_projects_deskew_and_perspective_tokens(self):
        quad = ((28, 25), (205, 13), (226, 139), (13, 150))
        artificial = replace(self.quality, tilt_deg=7, page_quad=quad, perspective_score=.15)
        original_polygon = [(43, 41), (66, 41), (66, 53), (43, 53)]
        for method in ("deskew", "perspective"):
            with self.subTest(method=method):
                variant = recipe(self.original, method, artificial)
                self.assertTrue(variant.applied)
                forward = np.linalg.inv(variant.to_source)
                raster_polygon = [point(forward, *xy) for xy in original_polygon]
                token = project_ocr([("23", .95, raster_polygon)], variant.to_source, self.original.size)[0]
                np.testing.assert_allclose(token.bbox, (43/240, 41/160, 23/240, 12/160), atol=1e-12)

    def test_layout_keeps_color_raster_when_page_uses_grayscale(self):
        gray = recipe(self.original, "grayscale", self.quality).image
        self.assertEqual(gray.getpixel((40, 30))[0], gray.getpixel((40, 30))[1])
        self.assertNotEqual(self.original.getpixel((40, 30))[0], self.original.getpixel((40, 30))[1])
        with patch("pr05c_lab.detect", return_value=None) as detect:
            layout_evaluation(self.original, [], "PRODUCTION_NOTE", "demo", self.quality, Reader(), False, {})
        self.assertIs(detect.call_args.args[0], self.original)

    def test_benchmark_writes_private_variant_without_modifying_source(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            path = root / "source.png"
            self.original.save(path)
            before = path.read_bytes()
            asset = {"path": path, "image_id": "photo", "physical_document_id": "sheet",
                     "document_type": "PRODUCTION_NOTE", "format": "PNG", "data_scope": "synthetic_control",
                     "asset_sha256": digest(before)}
            result = benchmark(asset, root / "output", {}, ("rgb", "rgb"), cache=True, use_crops=False, reader=Reader())
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual([item["page_cache_hit"] for item in result["variants"]], [False, True])
            self.assertEqual(result["variants"][0]["derived_sha256"], digest((root / "output/rgb.png").read_bytes()))

    def test_source_and_reference_hashes_checked_before_ocr(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            path = root / "source.png"
            self.original.save(path)
            asset = {"path": path, "asset_sha256": "bad", "image_id": "photo"}
            with self.assertRaisesRegex(ValueError, "checksum"):
                benchmark(asset, root / "output", {}, ("rgb",), reader=Reader())
            asset["asset_sha256"] = digest(path.read_bytes())
            with self.assertRaisesRegex(ValueError, "different original"):
                benchmark(asset, root / "output", {"image_id": "other"}, ("rgb",), reader=Reader())

    def test_lab_uses_shared_inventory_and_excludes_holdout(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            path = root / "source.png"
            self.original.save(path)
            image = {"image_id": "photo", "relative_path": path.name, "asset_sha256": digest(path.read_bytes()),
                     "format": "PNG", "permission_ref": "test-auth", "anonymization_review": "test-review",
                     "conditions": {"lighting": "synthetic"}}
            document = {"physical_document_id": "sheet", "document_type": "PRODUCTION_NOTE", "split": "holdout",
                        "data_scope": "prospective_authorized_real", "images": [image],
                        "submissions": [{"submission_id": "sub", "image_id": "photo", "revision_id": "r1",
                                         "revision_order": 1, "parent_revision_id": None}]}
            manifest = root / "manifest.json"
            arguments = ["pr05c_lab.py", "--manifest", str(manifest), "--asset-root", str(root), "--image-id", "photo",
                         "--output", str(root / "output")]
            with patch.object(sys, "argv", arguments), patch("pr05c_lab.benchmark") as call:
                manifest.write_text(json.dumps({"documents": [document], "annotation_plan": []}), encoding="utf-8")
                with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
                    main()
                call.assert_not_called()
                document["split"] = "development"
                manifest.write_text(json.dumps({"documents": [document], "annotation_plan": []}), encoding="utf-8")
                main()
            self.assertEqual(call.call_args.args[0]["physical_document_id"], "sheet")
            self.assertEqual(call.call_args.args[0]["image_id"], "photo")


if __name__ == "__main__":
    unittest.main()

