from hashlib import sha256
from importlib.util import find_spec
from io import BytesIO
from unittest import TestCase, skipUnless
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
from PIL import Image

from main import app
from ocr_service import SCHEMAS

if find_spec("cv2") and find_spec("numpy"):
    from ocr_adaptive_research import PageCache
    from ocr_production_integration import read_layout_note
    from test_ocr_layout_first import make_sheet


@skipUnless(find_spec("cv2") and find_spec("numpy"), "layout-first uses the Paddle extra")
class ProductionIntegrationTests(TestCase):
    def setUp(self):
        # These readers recognise the page by its source size, so it is not enlarged here.
        size = patch("ocr_service.OCR_SMALL_SIDE", 0)
        size.start()
        self.addCleanup(size.stop)

    def test_unhinted_structural_route_requires_a_ruled_production_table(self):
        from types import SimpleNamespace
        for ruling in ("full", "none"):
            with self.subTest(ruling=ruling):
                image, tokens = make_sheet(ruling=ruling)
                words = []
                for token in tokens:
                    x, y, w, h = token.bbox
                    left, top, right, bottom = x * image.width, y * image.height, (x+w) * image.width, (y+h) * image.height
                    words.append((token.text, token.confidence, [(left, top), (right, top), (right, bottom), (left, bottom)]))
                reader = SimpleNamespace(run=lambda raster: ([], words if raster.size == image.size else [], {}))
                with patch("ocr_production_integration.extract", return_value=None):
                    _, note, metadata = read_layout_note(image, True, asset="fixture", schema_version="1.0.0",
                                                         template_version="1.0.0", hint=None, factory="fixture",
                                                         cache=False, reader=reader)
                if ruling == "full":
                    self.assertEqual(note["document_type"], "PRODUCTION_NOTE")
                    self.assertEqual(metadata["layout_parser"], "layout-first")
                else:
                    self.assertIsNone(note)
                    self.assertEqual(metadata["layout_parser"], "legacy")

    def test_request_emits_digest_and_uses_grouped_candidate_evidence(self):
        image, tokens = make_sheet(warped=True)
        words = []
        for token in tokens:
            x, y, w, h = token.bbox
            left, top, right, bottom = x * image.width, y * image.height, (x + w) * image.width, (y + h) * image.height
            words.append((token.text, token.confidence, [(left, top), (right, top), (right, bottom), (left, bottom)]))

        class Reader:
            calls = 0

            def cache_identity(self):
                return "synthetic-ocr-v1"

            def run(self, raster):
                if raster.size == image.size:
                    self.calls += 1
                    return [], words, {}
                return [], [], {}

        reader = Reader()
        cache = PageCache(reader)
        def encoded(raster, compress_level):
            stream = BytesIO()
            raster.save(stream, "PNG", compress_level=compress_level)
            return stream.getvalue()

        source = encoded(image, 6)
        reencoded = encoded(image, 0)
        revised = image.copy()
        revised.putpixel((0, 0), (240, 187, 92))
        sources = [source, source, reencoded, encoded(revised, 6)]
        self.assertNotEqual(source, reencoded)
        payload = {key: str(uuid4()) for key in ("request_id", "document_id", "submission_id", "revision_id", "factory_id")}
        payload.update(schema_version="1.0.0", template_version="1.0.0", document_type_hint="PRODUCTION_NOTE",
                       image={"asset_id": str(uuid4()), "object_key": "a"*64, "mime_type": "image/png"})

        def run(source_image, preprocess, options):
            return read_layout_note(source_image, preprocess, reader=reader, page_cache=cache, **options)

        client = TestClient(app)
        settings = {"AI_SERVICE_INTERNAL_TOKEN": "test-token", "OCR_PRODUCTION_PARSER": "layout-first",
                    "OCR_EXACT_RASTER_CACHE": "true", "GEMINI_API_KEY": "fixture-disabled",
                    "GEMINI_VISION_MODEL": "fixture-disabled"}
        with (patch.dict("os.environ", settings), patch("ocr_service.load_media", side_effect=sources),
              patch("ocr_service.PADDLE_WORKER.run", side_effect=run),
              patch("ocr_service.reread", side_effect=AssertionError("No live OCR provider"))):
            result = []
            for _ in sources:
                reply = client.post("/internal/v1/ocr/extract", json=payload,
                                    headers={"X-Internal-Service-Token": "test-token"})
                self.assertEqual(reply.status_code, 200, reply.text)
                result.append(reply.json())
                payload["image"]["asset_id"] = str(uuid4())
                payload["submission_id"] = str(uuid4())
                payload["revision_id"] = str(uuid4())
        self.assertEqual(reader.calls, 2)
        self.assertEqual([item["processing"]["exact_raster_cache_hit"] for item in result], [False, True, True, False])
        self.assertEqual(len({item["submission_id"] for item in result}), 4)
        self.assertEqual(len({item["source_asset_id"] for item in result}), 4)
        for envelope, encoded_source in zip(result, sources, strict=True):
            SCHEMAS["extraction-envelope"].validate(envelope)
            self.assertEqual(envelope["processing"]["source_sha256"], sha256(encoded_source).hexdigest())
            self.assertEqual(envelope["processing"]["layout_parser"], "layout-first")
            self.assertEqual(envelope["processing"]["crop_policy"], "fixed-reuse")
            geometry = envelope["processing"]["row_output_geometry"]
            self.assertEqual([len(block) for block in geometry], [3, 3])
            self.assertTrue(any(row for block in geometry for row in block))
            groups = envelope["extraction"]["cane_blocks"]
            self.assertEqual([len(block["batches"]) for block in groups], [3, 3])
            for i, row in enumerate(row for block in groups for row in block["batches"]):
                self.assertNotIn("draft_batch_id", row)
                self.assertEqual(row["output"]["grade"]["normalized_value"], "AP")
                self.assertEqual(row["output"]["hasil_kg"]["normalized_value"], 21 + i)
                for field in row["output"].values():
                    self.assertEqual(field["evidence"][0]["asset_id"], envelope["source_asset_id"])

    def test_layout_cannot_collapse_distinct_readable_legacy_blocks(self):
        from types import SimpleNamespace

        image, _ = make_sheet()
        reader = SimpleNamespace(run=lambda image: ([], [], {}))
        legacy = {"document_type": "PRODUCTION_NOTE", "cane_blocks": [
            {"cane_label": {"status": "READ", "normalized_value": name}} for name in ("LOT-A", "LOT-B")]}
        layout = SimpleNamespace(groups=[object()], diagnostics={"ambiguous_headers": []},
                                 columns=[SimpleNamespace(key=key) for key in ("pan_number", "hasil_kg")])
        with (patch("ocr_production_integration.extract", return_value=legacy),
              patch("ocr_production_integration.detect", return_value=layout),
              patch("ocr_production_integration.run_crops", side_effect=AssertionError("Do not crop collapsed layout"))):
            _, note, metadata = read_layout_note(image, True, asset="fixture", schema_version="1.0.0",
                                                 template_version="1.0.0", hint="PRODUCTION_NOTE",
                                                 factory="fixture", cache=False, reader=reader)
        self.assertIs(note, legacy)
        self.assertEqual(metadata["layout_fallback"], "READABLE_BLOCKS_WOULD_BE_LOST")

    def test_cache_runtime_model_language_configuration_and_preprocessing_invalidation(self):
        class Reader:
            def cache_identity(self):
                return tuple(self.runtime)

            def run(self, raster):
                return [], [], {}

        reader = Reader()
        reader.runtime = ["PADDLEOCR", "model-a", "en", "options-a", "generation-a"]
        cache = PageCache(reader, capacity=16)
        raster = Image.new("RGB", (32, 32), "white")
        options = dict(asset="fixture", schema_version="1.0.0", template_version="1.0.0", hint=None,
                       factory="one", cache=True, reader=reader, page_cache=cache)

        def hit(preprocess=True):
            return read_layout_note(raster, preprocess, **options)[2]["exact_raster_cache_hit"]

        self.assertFalse(hit())
        self.assertTrue(hit())
        # Autocontrast leaves an all-white raster unchanged, so this miss
        # specifically exercises the preprocessing identity in the key.
        self.assertFalse(hit(preprocess=False))
        self.assertTrue(hit(preprocess=False))
        for i, value in enumerate(["other-engine", "model-b", "id", "options-b", "generation-b"]):
            with self.subTest(component=i):
                reader.runtime[i] = value
                self.assertFalse(hit())
                self.assertTrue(hit())
        with patch("ocr_production_integration.page_preprocessing", return_value=("preprocess-v2",)):
            self.assertFalse(hit())
            self.assertTrue(hit())
        cache.clear()
        self.assertFalse(hit())

    def test_same_block_count_still_rejects_lost_label_or_readable_row(self):
        from types import SimpleNamespace

        image, _ = make_sheet()
        reader = SimpleNamespace(run=lambda image: ([], [], {}))
        layout = SimpleNamespace(groups=[object()], diagnostics={"ambiguous_headers": []},
                                 columns=[SimpleNamespace(key=key) for key in ("pan_number", "hasil_kg")])
        field = {"status": "READ"}
        row = {"pan_number": field, "output": {"grade": field, "hasil_kg": field}, "cooking": {"jam_turun": field}}

        def note(label, rows):
            return {"document_type": "PRODUCTION_NOTE", "cane_blocks": [{"cane_label": {
                "status": "READ", "normalized_value": label}, "batches": rows}]}

        legacy = note("LOT-A", [row, row])
        for candidate, reason in ((note("LOT-B", [row, row]), "READABLE_BLOCK_LABEL_WOULD_BE_LOST"),
                                  (note("LOT-A", [row]), "READABLE_ROWS_WOULD_BE_LOST")):
            with (self.subTest(reason=reason), patch("ocr_production_integration.extract", return_value=legacy),
                  patch("ocr_production_integration.detect", return_value=layout),
                  patch("ocr_production_integration.structure", return_value=candidate),
                  patch("ocr_production_integration.apply_sticky_identity")):
                _, result, metadata = read_layout_note(image, True, asset="fixture", schema_version="1.0.0",
                                                       template_version="1.0.0", hint="PRODUCTION_NOTE",
                                                       factory="fixture", cache=False, reader=reader)
            self.assertIs(result, legacy)
            self.assertEqual(metadata["layout_fallback"], reason)

    def test_exact_raster_cache_does_not_cross_factory_scope(self):
        image, _ = make_sheet()
        class Reader:
            def run(self, raster):
                return raster.size

        cache = PageCache(Reader())
        self.assertFalse(cache.run(image, scope="factory-one")[1])
        self.assertTrue(cache.run(image.copy(), scope="factory-one")[1])
        self.assertFalse(cache.run(image, scope="factory-two")[1])
