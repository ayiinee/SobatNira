"""Fault injection through the existing Gemini reread adapter."""
import json
from pathlib import Path
import unittest
from unittest.mock import Mock, patch

import httpx
from PIL import Image

from ocr_service import ExtractionOptions, resolve_ambiguities


def provider_payload(value):
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(value)}]}}]}


class GeminiFaultTests(unittest.TestCase):
    def setUp(self):
        self.image = Image.new("RGB", (200, 200), "white")
        self.request = httpx.Request("POST", "https://generativelanguage.googleapis.com")

    def note(self, names):
        path = Path(__file__).resolve().parents[2] / "docs/ai/examples/truck-arrival-note.example.json"
        note = json.loads(path.read_text(encoding="utf-8"))
        for name in names:
            note["header"][name].update(status="AMBIGUOUS", normalized_value=None, raw_value="first",
                                         evidence=[{"asset_id": "fixture", "bbox": [.1, .1, .3, .2]}])
        return note

    def run_adapter(self, responses, names=("net_weight_kg",)):
        note = self.note(names)
        processing = {}
        with patch.dict("os.environ", {"GEMINI_API_KEY": "synthetic-only", "GEMINI_VISION_MODEL": "fixture-v1"}), \
             patch("ocr_service.httpx.post", side_effect=responses) as transport:
            issues = resolve_ambiguities(note, self.image, ExtractionOptions(), processing)
            for _, kwargs in transport.call_args_list:
                self.assertEqual(kwargs["timeout"], 8)
                self.assertNotIn("fixture", kwargs["json"]["contents"][0]["parts"][0]["text"])
        for name in names:
            self.assertEqual(note["header"][name]["normalized_value"], None)
            self.assertEqual(note["header"][name]["status"], "AMBIGUOUS")
        return processing, issues, transport.call_count

    def test_classified_faults_abstain_and_preserve_paddle(self):
        duplicate = provider_payload({"value": "1250"})
        duplicate["candidates"] *= 2
        cases = [
            (httpx.Response(429, request=self.request), "RATE_LIMITED"),
            (httpx.Response(500, request=self.request), "SERVICE_UNAVAILABLE"),
            (httpx.Response(503, request=self.request), "SERVICE_UNAVAILABLE"),
            (httpx.ReadTimeout("synthetic delay"), "TIMEOUT"),
            (httpx.ConnectError("synthetic unavailable"), "NETWORK_ERROR"),
            (httpx.Response(200, text="{", request=self.request), "INVALID_RESPONSE"),
            (httpx.Response(200, json=provider_payload({}), request=self.request), "INVALID_RESPONSE"),
            (httpx.Response(200, json=provider_payload({"value": []}), request=self.request), "INVALID_RESPONSE"),
            (httpx.Response(200, json=duplicate, request=self.request), "INVALID_RESPONSE"),
        ]
        for mock, code in cases:
            with self.subTest(code=code):
                processing, issues, calls = self.run_adapter([mock])
                self.assertEqual(processing["vision_error_counts"], {code: 1})
                self.assertIn("VISION_UNAVAILABLE", [issue["code"] for issue in issues])
                self.assertEqual(calls, 1)

    def test_later_field_recovers_and_the_document_budget_is_three(self):
        good = httpx.Response(200, json=provider_payload({"value": "corrected"}), request=self.request)
        limited = httpx.Response(429, request=self.request)
        processing, issues, calls = self.run_adapter([limited, good, good],
            ("arrival_date", "supplier_name", "vehicle_number", "net_weight_kg"))
        self.assertEqual(calls, 3)
        self.assertEqual(processing["vision_error_counts"], {"RATE_LIMITED": 1})
        self.assertEqual(sum(issue["code"] == "OCR_VISION_DISAGREE" for issue in issues), 2)

    def test_journal_start_and_terminal_acknowledgements_gate_gemini_candidates(self):
        settings = {"GEMINI_API_KEY": "synthetic-only", "GEMINI_VISION_MODEL": "fixture-v1"}
        for acknowledgements, provider_calls in [([False], 0), ([True, False], 1), ([True, True], 1)]:
            with self.subTest(acknowledgements=acknowledgements):
                note = self.note(("net_weight_kg",))
                journal = Mock(side_effect=acknowledgements)
                with patch.dict("os.environ", settings), \
                     patch("ocr_service.reread", return_value=("1250", {})) as provider:
                    issues = resolve_ambiguities(note, self.image, ExtractionOptions(), {}, journal)
                self.assertEqual(provider.call_count, provider_calls)
                self.assertEqual(journal.call_args_list[0].args, (1, "start", None, None))
                if provider_calls:
                    attempt, phase, duration, code = journal.call_args_list[1].args
                    self.assertEqual((attempt, phase, code), (1, "finish", None))
                    self.assertGreaterEqual(duration, 0)
                self.assertEqual(note["header"]["net_weight_kg"]["normalized_value"], None)
                self.assertEqual("OCR_VISION_DISAGREE" in [issue["code"] for issue in issues], all(acknowledgements))
