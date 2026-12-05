"""Keep the research ledger behind the real owner API contract."""

import importlib.util
import unittest

if importlib.util.find_spec("numpy") is None or importlib.util.find_spec("cv2") is None:
    raise unittest.SkipTest("Lab tests need the OCR extra: uv run --locked --extra paddle")

from tempfile import TemporaryDirectory
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
import httpx

from pr05d2_demo import build_demo
from pr05d2_web import build_app
from pr05f3_execution_proxy import ExecutionProxy


class ExecutionProxyTest(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        tree = Path(temp.name) / "lab"
        build_demo(tree)
        self.tenant, self.factory = uuid4(), uuid4()
        proxy = ExecutionProxy("http://127.0.0.1:3210", self.tenant, self.factory)
        self.client = TestClient(build_app(tree, "synthetic-reviewer", execution_proxy=proxy),
                                 base_url="http://127.0.0.1:8765", client=("127.0.0.1",5000))
        self.addCleanup(self.client.close)

    def test_forward_only_get_authorized_filter_and_reject_untrusted_url(self):
        requests = []
        def handler(request):
            requests.append(request)
            return httpx.Response(200, json={"items": [], "next_cursor": None})
        async_client = httpx.AsyncClient
        with patch("pr05f3_execution_proxy.httpx.AsyncClient",
                   side_effect=lambda **options: async_client(**options, transport=httpx.MockTransport(handler))):
            path = "/api/ai-executions"
            self.assertEqual(self.client.get(path).status_code, 401)
            auth = {"Authorization": "Bearer synthetic-owner"}
            self.assertEqual(self.client.get(path + "?url=https://example.invalid", headers=auth).status_code, 400)
            self.assertEqual(self.client.get(path + "?status=FAILED", headers=auth).status_code, 200)
            self.assertEqual(len(requests), 1)
            sent = requests[0]
            self.assertEqual(sent.method, "GET")
            self.assertEqual(sent.url.path, f"/tenants/{self.tenant}/factories/{self.factory}/ai-executions")
            self.assertEqual(sent.url.params["status"], "FAILED")
            self.assertEqual(sent.headers["authorization"], auth["Authorization"])
            self.assertNotIn("cookie", sent.headers)
        for origin in ("https://127.0.0.1:3210", "http://localhost:3210",
                       "http://127.0.0.1:3210/private", "http://value@127.0.0.1:3210"):
            with self.subTest(origin=origin), self.assertRaises(ValueError):
                ExecutionProxy(origin,self.tenant,self.factory)

    def test_ledger_cannot_mutate_or_echo_backend_error(self):
        path = "/api/ai-executions"
        token = self.client.get("/api/session").json()["token"]
        headers={"Origin":"http://127.0.0.1:8765","X-Lab-Token":token,
                 "Authorization":"Bearer synthetic-only"}
        self.assertEqual(self.client.post(path, json={},headers=headers).status_code, 405)
        self.assertEqual(self.client.get(path,headers={"Host": "example.invalid"}).status_code, 403)
        self.assertEqual(self.client.get(path+"/broken",headers=headers).status_code, 422)
        async_client=httpx.AsyncClient
        def deny(_):
            return httpx.Response(403,json={"secret":"fake-credential-do-not-echo"})
        with patch("pr05f3_execution_proxy.httpx.AsyncClient",
                   side_effect=lambda **options: async_client(**options,transport=httpx.MockTransport(deny))):
            reply=self.client.get(path,headers=headers)
        self.assertEqual(reply.status_code,403)
        self.assertEqual(reply.headers["cache-control"],"no-store")
        self.assertNotIn("fake-credential",reply.text)
