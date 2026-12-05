"""Exercise the read-only research view and its output projection."""

import importlib.util
import unittest

if importlib.util.find_spec("numpy") is None or importlib.util.find_spec("cv2") is None:
    raise unittest.SkipTest("Lab tests need the OCR extra: uv run --locked --extra paddle")

import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

from fastapi.testclient import TestClient

from pr05d2_demo import build_demo
from pr05d2_web import build_app
from pr05f7_readiness_view import COUNTS, QUEUES, load_readiness


class CutoverReadinessTest(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.workspace = root / "lab"
        build_demo(self.workspace)
        self.report = root / "preflight.json"
        self.fixture = {
            "schemaVersion": 1, "target": "fixture", "checkedAt": "2026-11-27T10:00:00Z",
            "status": "PASS", "readOnly": True, "pending": {"business": 0, "ocr": 0}, "index": "MATCH",
            "queues": [{"name": name, "state": "PRESENT", **dict.fromkeys(COUNTS, 0)} for name in QUEUES],
            "processInventory": "PASS", "operationalApproval": "PASS", "secret": "fake-secret-in-report",
        }
        self.fixture["queues"][2]["unknown"] = 2
        self.fixture["queues"][2]["destination"] = "synthetic-private-data"

    def write(self):
        self.report.write_text(json.dumps(self.fixture), encoding="utf-8")

    def test_returns_only_aggregate_fixture_evidence_and_denies_writes(self):
        self.write()
        with TestClient(build_app(self.workspace, "synthetic-reviewer", cutover_report=self.report),
                        base_url="http://127.0.0.1:8765", client=("127.0.0.1", 5000)) as client:
            url = "/api/cutover-readiness"
            self.assertEqual(client.get("/ui/cutover-readiness.js").status_code, 200)
            result = client.get(url)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.headers["cache-control"], "no-store")
            report = result.json()["report"]
            self.assertEqual(report["queues"][2]["unknown"], 2)
            self.assertEqual((report["processInventory"], report["operationalApproval"]), ("NOT_RUN", "NOT_RUN"))
            self.assertNotIn("fake-secret", result.text)
            self.assertNotIn("synthetic-private-data", result.text)
            self.assertEqual(client.get(url, headers={"Host": "example.invalid"}).status_code, 403)
            headers = {"Origin": "http://127.0.0.1:8765", "X-Lab-Token": client.get("/api/session").json()["token"]}
            self.assertEqual(client.post(url, json={}, headers=headers).status_code, 405)

    def test_invalid_config_is_rejected(self):
        for changes in ({"target": "staging"}, {"readOnly": False}, {"queues": []}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.report.write_text(json.dumps({**self.fixture, **changes}), encoding="utf-8")
                load_readiness(self.report)
