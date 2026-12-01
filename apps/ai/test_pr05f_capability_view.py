import importlib.util
import unittest

if importlib.util.find_spec("numpy") is None or importlib.util.find_spec("cv2") is None:
    raise unittest.SkipTest("Lab tests need the OCR extra: uv run --locked --extra paddle")

import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from fastapi.testclient import TestClient
from pydantic import ValidationError

from pr05d2_demo import build_demo
from pr05d2_web import build_app
from pr05f_capability_view import load_matrix


class AiCapabilityViewTest(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.workspace = root / "synthetic"
        build_demo(self.workspace)
        self.path = root / "matrix.json"
        self.matrix = {"schema_version": 1, "scope": "SYNTHETIC_LOCAL", "capabilities": [
            {"id": "fixture-" + str(index), "name": "Synthetic fixture", "status": status,
             "provider": "Mock-only", "provider_status": status, "execution_id": "fixture-run",
             "input": "Synthetic metadata only", "output": "Synthetic result", "evidence": ["fixture-evidence"],
             "confidence": 0.98 if index == 0 else None, "validation": "Fixture only", "human_review": "Required",
             "error": None, "duration_ms": index}
            for index, status in enumerate(["PASS", "FAIL", "BLOCKED", "NOT_RUN", "NOT_IMPLEMENTED"])
        ]}
        self.path.write_text(json.dumps(self.matrix), encoding="utf-8")

    def client(self, path):
        client = TestClient(build_app(self.workspace, "synthetic-reviewer", path),
                            base_url="http://127.0.0.1:8765", client=("127.0.0.1", 5000))
        self.addCleanup(client.close)
        return client

    def test_view_is_read_only_and_preserves_all_five_statuses(self):
        client = self.client(self.path)
        self.assertIn("Kapabilitas AI", client.get("/").text)
        self.assertEqual(client.get("/ai-capabilities").status_code, 200)
        self.assertEqual(client.get("/ui/capabilities.js").status_code, 200)
        response = client.get("/api/ai-capabilities")
        self.assertEqual(response.json(), self.matrix)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertEqual(client.get("/api/ai-capabilities", headers={"Host": "example.invalid"}).status_code, 403)
        token = client.get("/api/session").json()["token"]
        self.assertEqual(client.post("/api/ai-capabilities", json={}, headers={
            "Origin": "http://127.0.0.1:8765", "X-Lab-Token": token}).status_code, 405)

    def test_unconfigured_matrix_unavailable(self):
        self.assertEqual(self.client(None).get("/api/ai-capabilities").status_code, 404)

    def test_execution_history_is_read_only_timestamped_and_correlated(self):
        execution = {
            "agent": "DocumentProcessor", "provider": "Local PaddleOCR", "task_id": "fixture-job",
            "execution_id": "fixture-attempt-2", "correlation_id": "fixture-revision", "status": "PASS",
            "lifecycle_status": "COMPLETED", "started_at": "2026-11-27T03:00:00Z",
            "completed_at": "2026-11-27T03:00:02Z", "duration_ms": 2000, "retry_count": 1,
            "input": "Synthetic sheet", "output": "One reviewed row", "evidence": ["proof-ref"],
            "validation": "Same row", "human_review": "Required", "error": "ocr_rate_limited",
        }
        self.matrix["executions"] = [execution]
        self.path.write_text(json.dumps(self.matrix), encoding="utf-8")
        client = self.client(self.path)
        self.assertIn("Riwayat eksekusi uji", client.get("/ai-capabilities").text)
        self.assertEqual(client.get("/api/ai-capabilities").json()["executions"], [execution])
        for key, value in (("completed_at", "2026-11-26T03:00:00Z"),
                           ("task_id", "sk-never-render-this-value"),
                           ("output", "Synthetic private URL file:///one.png"),
                           ("input", "Fixture phone +12025550101")):
            self.matrix["executions"] = [{**execution, key: value}]
            self.path.write_text(json.dumps(self.matrix), encoding="utf-8")
            with self.subTest(key=key), self.assertRaises(ValidationError):
                load_matrix(self.path)
        self.matrix["executions"] = [execution, execution]
        self.path.write_text(json.dumps(self.matrix), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "DUPLICATE_EXECUTION"):
            load_matrix(self.path)

    def test_rejects_private_schema_fields_and_duplicate_id(self):
        self.matrix["capabilities"][0]["source_image"] = "<private>"
        self.path.write_text(json.dumps(self.matrix), encoding="utf-8")
        with self.assertRaises(ValidationError):
            load_matrix(self.path)
        self.matrix["capabilities"][0].pop("source_image")
        summary = self.matrix["capabilities"][0]["input"]
        self.matrix["capabilities"][0]["input"] = "postgres://fixture:password@example.invalid/fixture"
        self.path.write_text(json.dumps(self.matrix), encoding="utf-8")
        with self.assertRaisesRegex(ValidationError, "CAPABILITY_MATRIX_PRIVATE_REFERENCE"):
            load_matrix(self.path)
        self.matrix["capabilities"][0]["input"] = summary
        self.matrix["capabilities"][1]["id"] = self.matrix["capabilities"][0]["id"]
        self.path.write_text(json.dumps(self.matrix), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "DUPLICATE_ID"):
            load_matrix(self.path)
