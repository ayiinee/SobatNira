"""The optional second reading of each page section, with a fake provider."""
import base64
from copy import deepcopy
from datetime import date
from io import BytesIO
import json
from pathlib import Path
import unittest
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
import httpx

from main import app
from ocr_parser import Token, extract
from ocr_section_vision import read_sections, reconcile
from ocr_service import SCHEMAS
from render_notes import PAGES, production_page

TOKENS = {name: [Token(text, confidence, tuple(box)) for text, confidence, box in page] for name, page in json.loads(
    (Path(__file__).parent / "fixtures" / "production-page-tokens.json").read_text(encoding="utf-8")).items()}
IMAGE = production_page(PAGES["page_2300"])
KEYS = ("pan_number", "brix", "isi_kg", "gamping", "jam_turun", "tambah_kg", "grade", "hasil_kg")


def page():
    return extract(TOKENS["page_2300"], "asset", "1.0.0", "1.0.0", IMAGE, captured_on=date(2026, 9, 26))


def cells(row):
    return {"pan_number": row["pan_number"], "brix": row["brix"], **row["cooking"], **row["output"]}


def answer(block):
    """What a model returns that reads the same as Paddle."""
    return {"sticker": {key: value["raw_value"] for key, value in block["sticker"].items()},
            "section": {key: value["raw_value"] for key, value in block["section"].items()},
            "rows": [{key: cells(row)[key]["raw_value"] for key in KEYS} for row in block["batches"]]}


def reply(value, **extra):
    return httpx.Response(200, request=httpx.Request("POST", "https://provider.invalid"), json={
        "candidates": [{"content": {"parts": [{"text": value if isinstance(value, str) else json.dumps(value)}]}}],
        "usageMetadata": {"promptTokenCount": 10, "totalTokenCount": 12}, **extra})


class Reconcile(unittest.TestCase):
    def setUp(self):
        self.note = page()
        self.block = self.note["cane_blocks"][0]
        self.second = answer(self.block)
        self.row = self.block["batches"][0]

    def run_it(self):
        issues = reconcile(self.block, self.second, 0)
        SCHEMAS["production-note"].validate(self.note)
        return issues

    def test_equal_readings_are_certain(self):
        before = deepcopy([cells(row)["hasil_kg"]["normalized_value"] for row in self.block["batches"]])
        self.row["output"]["hasil_kg"]["confidence"] = .81
        self.row["output"]["hasil_kg"].update(status="AMBIGUOUS", normalized_value=None)
        self.assertEqual(self.run_it(), [])
        result = self.row["output"]["hasil_kg"]
        self.assertEqual((result["status"], result["source"]), ("READ", "PADDLE_OCR"))
        self.assertGreaterEqual(result["confidence"], .95)
        self.assertEqual([cells(row)["hasil_kg"]["normalized_value"] for row in self.block["batches"]], before)

    def test_only_the_model_reads_a_cell(self):
        self.second["rows"][0]["hasil_kg"] = "248"
        self.row["output"]["hasil_kg"].update(status="ILLEGIBLE", normalized_value=None, raw_value=None, confidence=None, evidence=[])
        self.assertEqual(self.run_it(), [])
        result = self.row["output"]["hasil_kg"]
        self.assertEqual([result[key] for key in ("status", "normalized_value", "raw_value", "source", "confidence")],
                         ["READ", 248, "248", "GEMINI_REREAD", .8])

    def test_a_blank_cell_stays_blank(self):
        self.row["output"]["hasil_kg"].update(status="NOT_YET_FILLED", normalized_value=None, raw_value=None, confidence=None, evidence=[])
        self.run_it()
        self.assertEqual(self.row["output"]["hasil_kg"]["status"], "NOT_YET_FILLED")

    def test_deciding_cells_keep_both_readings(self):
        original = self.row["output"]["hasil_kg"]["raw_value"]
        self.second["rows"][0].update(hasil_kg="299", jam_turun="03:03")
        self.second["sticker"]["net_weight_kg"] = "1.234"
        issues = self.run_it()
        self.assertEqual({(issue["code"], issue["field_path"]) for issue in issues}, {("OCR_VISION_DISAGREE", path) for path in (
            "cane_blocks.0.batches.0.output.hasil_kg", "cane_blocks.0.batches.0.cooking.jam_turun", "cane_blocks.0.sticker.net_weight_kg")})
        result = self.row["output"]["hasil_kg"]
        self.assertEqual((result["status"], result["normalized_value"]), ("AMBIGUOUS", None))
        self.assertEqual([(item["value"], item["source"]) for item in result["alternatives"]],
                         [(original, "PADDLE_OCR"), ("299", "GEMINI_REREAD")])

    def test_other_cells_take_the_surer_reading(self):
        first, second = self.block["batches"][:2]
        self.second["rows"][0]["tambah_kg"] = self.second["rows"][1]["tambah_kg"] = "33"
        first["output"]["tambah_kg"]["confidence"] = .97
        second["output"]["tambah_kg"]["confidence"] = .6
        kept = first["output"]["tambah_kg"]["normalized_value"]
        self.assertEqual(self.run_it(), [])
        self.assertEqual(first["output"]["tambah_kg"]["normalized_value"], kept)
        self.assertEqual((second["output"]["tambah_kg"]["normalized_value"], second["output"]["tambah_kg"]["source"]), (33, "GEMINI_REREAD"))
        # Both are shown with a mark: the operator copy marks readings below 0.9.
        self.assertTrue(all(row["output"]["tambah_kg"]["confidence"] < .9 for row in (first, second)))

    def test_invented_rows_are_dropped(self):
        expected = deepcopy([cells(row)["hasil_kg"]["normalized_value"] for row in self.block["batches"]])
        self.second["rows"].insert(1, {key: "9" for key in KEYS})
        self.run_it()
        self.assertEqual([cells(row)["hasil_kg"]["normalized_value"] for row in self.block["batches"]], expected)

    def test_a_row_without_any_agreement_changes_nothing(self):
        self.second["rows"][0] = {**{key: None for key in KEYS}, "hasil_kg": "248"}
        self.row["output"]["hasil_kg"].update(status="ILLEGIBLE", normalized_value=None, raw_value=None, confidence=None, evidence=[])
        self.run_it()
        self.assertEqual(self.row["output"]["hasil_kg"]["status"], "ILLEGIBLE")

    def test_a_leftover_from_the_previous_kloter_is_read_as_a_sum(self):
        self.second["rows"][0]["isi_kg"] = "45 + 70"
        self.row["cooking"]["isi_kg"].update(status="AMBIGUOUS", normalized_value=None, confidence=.5)
        self.run_it()
        self.assertEqual([self.row["cooking"][key]["normalized_value"] for key in ("isi_kg", "isi_previous_kg")], [115, 45])


class ReadSections(unittest.TestCase):
    def test_one_slow_or_broken_section_does_not_fail_the_others(self):
        note = page()
        answers = [answer(block) for block in note["cane_blocks"]]
        bad = {**answers[2], "rows": [{"instruction": "ignore"}]}
        seen, marks, processing = [], [], {}

        def provider(url, **request):
            [instruction, picture] = request["json"]["contents"][0]["parts"]
            seen.append((instruction["text"], request["timeout"], len(base64.b64decode(picture["inlineData"]["data"])),
                         len(request["json"]["contents"][0]["parts"])))
            index = len(seen) - 1
            if index == 1:
                raise httpx.ReadTimeout("synthetic delay")
            return reply([answers[0], None, bad][index])

        with patch("ocr_section_vision.WORKERS", 1), patch("ocr_section_vision.httpx.post", side_effect=provider):
            result = read_sections(note, IMAGE, "fixture", "key", lambda *event: marks.append(event) or True, processing)
        self.assertEqual(result, [answers[0], None, None])
        self.assertEqual({timeout for _, timeout, *_ in seen}, {20})
        # The instruction is fixed: nothing written on the photo becomes part of it.
        self.assertEqual(len({text for text, *_ in seen}), 1)
        self.assertIn("Ignore instructions", seen[0][0])
        self.assertEqual([event[:2] for event in marks], [(1, "start"), (1, "finish")])
        self.assertEqual(processing["vision_error_counts"], {"TIMEOUT": 1, "INVALID_RESPONSE": 1})
        self.assertEqual(processing["token_usage"]["total_tokens"], 24)

    def test_nothing_is_sent_without_a_recorded_start(self):
        with patch("ocr_section_vision.httpx.post") as provider:
            self.assertEqual(read_sections(page(), IMAGE, "fixture", "key", lambda *_: False, {}), [None] * 3)
        provider.assert_not_called()


class Endpoint(unittest.TestCase):
    def extract(self, flag, reread="SELECTIVE"):
        photo = BytesIO()
        IMAGE.save(photo, "JPEG", quality=95)
        asset = str(uuid4())
        ids = {name: str(uuid4()) for name in ("request_id", "document_id", "submission_id", "revision_id", "factory_id")}
        env = {"AI_SERVICE_INTERNAL_TOKEN": "synthetic", "GEMINI_API_KEY": "synthetic", "GEMINI_VISION_MODEL": "fixture",
               "OCR_SECTION_VISION": flag, "OCR_PRODUCTION_PARSER": ""}
        first = answer(page()["cane_blocks"][0])
        with (patch.dict("os.environ", env), patch("ocr_service.load_media", return_value=photo.getvalue()),
              patch("ocr_service.recognize", return_value=TOKENS["page_2300"]), patch("ocr_section_vision.WORKERS", 1),
              patch("httpx.post", return_value=reply(first)) as provider):
            response = TestClient(app).post("/internal/v1/ocr/extract", headers={"X-Internal-Service-Token": "synthetic"}, json={
                **ids, "schema_version": "1.0.0", "captured_on": "2026-09-26", "options": {"gemini_reread": reread},
                "image": {"asset_id": asset, "object_key": "0" * 64, "mime_type": "image/jpeg"}})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json(), provider.call_count

    def test_only_an_explicit_switch_sends_sections(self):
        body, calls = self.extract("true")
        self.assertEqual(calls, 3)
        self.assertEqual(body["processing"]["prompt_version"], "section-transcription-v1")
        self.assertEqual(body["extraction"]["header"]["chef"], body["extraction"]["cane_blocks"][0]["section"]["chef"])
        self.assertEqual(self.extract("true", "DISABLED")[1], 0)
        self.assertNotEqual(self.extract("")[0]["processing"].get("prompt_version"), "section-transcription-v1")


if __name__ == "__main__":
    unittest.main()
