"""Synthetic tests for the isolated research web lab."""

import importlib.util
import unittest

if importlib.util.find_spec("numpy") is None or importlib.util.find_spec("cv2") is None:
    raise unittest.SkipTest("Lab tests need the OCR extra: uv run --locked --extra paddle")

from copy import deepcopy
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient

from pr05b_dataset import index_review
from pr05d2_demo import build_demo, FIRST, SECOND
from pr05d2_store import Research, json_text
from pr05d2_web import build_app

URL = "http://127.0.0.1:8765"
GRADE = [.61,.27,.08,.10]
WEIGHT = [.72,.27,.10,.10]
ROW = [.22,.25,.73,.14]


class ResearchWebTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)/"lab"
        build_demo(self.root)
        self.app = build_app(self.root,"synthetic-reviewer")
        self.client = TestClient(self.app,base_url=URL,client=("127.0.0.1",5000))
        self.addCleanup(self.client.close)
        self.token = self.client.get("/api/session").json()["token"]
        self.url = f"/api/images/{FIRST}"

    def post(self,path,data):
        return self.client.post(path,json=data,headers={"Origin":URL,"X-Lab-Token":self.token})

    def work(self):
        return self.client.get(self.url+"/work").json()

    def values(self,state,grade="AP", weight=21):
        payload = []
        for row in state["annotations"]:
            field, group = row["field"], row["row_id"]
            sample = {"row_boundary":(None,ROW),"grade":(grade,GRADE),"hasil_kg":(weight,WEIGHT)}.get(field)
            if group=="baris-1" and sample:
                value,box=sample
                record={"status":"VERIFIED","raw_transcription":str(value) if value is not None else None,
                        "normalized_value":value,"source_bbox":box}
            else:
                record={"status":"UNVERIFIED"}
            payload.append(record)
        return {"seq":state["seq"],"annotations":payload}

    def submit(self,number,grade="AP",weight=21):
        response = self.post(f"{self.url}/pass/{number}/submit",self.values(self.work(),grade,weight))
        self.assertEqual(response.status_code,200,response.text)

    def finalize(self, decisions=None):
        state = self.work()
        return self.post(self.url+"/final",{"seq":state["seq"],"decisions":decisions or {}})

    def create_capture(self, wrong=False):
        # Controlled synthetic predictions. The browser evidence uses a separate native capture.
        state = self.work()
        folder = self.root/"captures"/FIRST
        folder.mkdir(parents=True)
        original = (self.root/"assets"/f"{FIRST}.png").read_bytes()
        (folder/"rgb.png").write_bytes(original)
        sha = sha256(original).hexdigest()
        meta = state["meta"]
        report={"status":"PASS","image_id":FIRST,"source_sha256":sha,"source_size":meta["image_dimensions"],
                "physical_document_id":meta["physical_document_id"],
                "variants":[{"method":"rgb","derived_sha256":sha,"page_status":"INFERRED"}]}
        tokens=[{"text":"AP","confidence":.99,"bbox":GRADE},{"text":"21","confidence":.99,"bbox":WEIGHT}]
        def reading(value,box):
            return {"status":"READ","normalized_value":value,
                    "evidence":[{"asset_id":FIRST,"coordinate_space":"ORIGINAL_IMAGE_NORMALIZED","bbox":box}]}
        row={"source_bbox":ROW,"hasil_anchor":WEIGHT,"block_index":0,"row_reference":"ROW-1",
             "fields":{"grade":reading("AP",GRADE),"hasil_kg":reading(21,[.72,.52,.10,.10] if wrong else WEIGHT)}}
        capture={"derived_sha256":sha,"page_tokens_original_normalized":tokens,"predictions":{
            "header":{},"rows":[row],"blocks":[{"source_bbox":ROW,"block_reference":"BLOCK-1"}],"stickies":[]}}
        for name,obj in (("results",report),("rgb",capture)):
            (folder/f"{name}.json").write_text(json_text(obj),encoding="utf-8")
        return folder

    def test_dashboard_queue_image_and_revision_links(self):
        for route in ("/","/ui/lab.css","/ui/lab.js","/ui/geometry.js"):
            res=self.client.get(route)
            self.assertEqual(res.status_code,200)
            self.assertEqual(res.headers["cache-control"],"no-store")
        queue=self.client.get("/api/queue").json()
        self.assertEqual(queue["field_status"],"BLOCKED_FIELD_DATA")
        self.assertEqual(queue["documents"],1)
        self.assertEqual(len(queue["items"]),2)
        self.assertEqual(queue["items"][1]["parent_revision_id"],queue["items"][0]["revision_id"])
        self.assertEqual(queue["items"][0]["split"],queue["items"][1]["split"])
        self.assertEqual(queue["items"][0]["provenance"],"SYNTHETIC")
        res=self.client.get(self.url+"/source")
        self.assertEqual(res.headers["content-type"],"image/png")
        self.assertEqual(sha256(res.content).hexdigest(),queue["items"][0]["sha256"])

    def test_save_resume_lock_pass1_and_pass2_isolation(self):
        original=self.work()
        body=self.values(original,"SECRET-GRADE")
        draft=self.post(self.url+"/pass/1/draft",body)
        self.assertEqual(draft.status_code,200)
        self.assertIn("SECRET-GRADE",json_text(self.work()))
        self.assertEqual(self.post(self.url+"/pass/1/submit",body).json()["error"],"STALE_DRAFT")
        self.assertEqual(self.post(self.url+"/pass/2/submit",self.values(self.work())).status_code,409)
        self.submit(1,"SECRET-GRADE")
        hidden=self.work()
        self.assertEqual(hidden["phase"],"pass2")
        self.assertNotIn("SECRET-GRADE",json_text(hidden))
        for suffix in ("/ocr","/audit","/export/annotations"):
            self.assertEqual(self.client.get(self.url+suffix).status_code,409)
        self.assertEqual(self.post(self.url+"/pass/1/draft",self.values(hidden)).status_code,409)

    def test_compare_bbox_disagreement_and_ambiguity_preservation(self):
        self.submit(1,"AP",21)
        state=self.work()
        body=self.values(state,"AP",22)
        for meta,data in zip(state["annotations"],body["annotations"],strict=True):
            if meta["field"]=="hasil_kg" and meta["row_id"]=="baris-1":
                data["source_bbox"]=[.73,.27,.09,.10]
        self.assertEqual(self.post(self.url+"/pass/2/submit",body).status_code,200)
        comparison=self.work()
        difference=next(i for i in comparison["comparison"] if i["differences"])
        self.assertTrue(difference["row_pair_discrepancy"])
        self.assertIn("source_bbox",difference["differences"])
        self.assertEqual(self.finalize().status_code,422)
        result=self.finalize({str(difference["index"]):{"choice":"ambiguous","reason":"SYNTHETIC ambiguous"}})
        self.assertEqual(result.status_code,200)
        final=self.work()["final"]
        weight=final["annotations"][difference["index"]]
        self.assertEqual((weight["status"],weight["normalized_value"]),("AMBIGUOUS",None))
        self.assertEqual(final["decisions"][0]["reason"],"SYNTHETIC ambiguous")

    def test_wrong_row_and_invalid_box_refused(self):
        state=self.work()
        rows=self.values(state)
        index=next(i for i,row in enumerate(state["annotations"]) if row["row_id"]=="baris-1" and row["field"]=="hasil_kg")
        rows["annotations"][index]["source_bbox"]=[.75,.75,.10,.1]
        self.assertEqual(self.post(self.url+"/pass/1/submit",rows).json()["error"],"GRADE_HASIL_ROW_EVIDENCE_CONFLICT")
        rows["annotations"][index]["source_bbox"]=[.9,.27,.2,.1]
        self.assertEqual(self.post(self.url+"/pass/1/draft",rows).json()["error"],"INVALID_SOURCE_BBOX")

    def test_ocr_unlock_use_source_evidence_and_metric_denominators(self):
        self.create_capture(wrong=True)
        self.assertEqual(self.client.get(self.url+"/ocr").status_code,409)
        self.submit(1)
        self.assertEqual(self.client.get(self.url+"/ocr").status_code,409)
        self.submit(2)
        self.assertIsNone(self.client.get(self.url+"/ocr").json()["metrics"])
        self.assertEqual(self.finalize().status_code,200)
        ocr=self.client.get(self.url+"/ocr").json()
        result=ocr["metrics"]
        self.assertEqual(ocr["dataset_scope"],"SYNTHETIC")
        self.assertEqual(result["raw"]["exact"]["correct"],2)
        self.assertEqual(result["fields"]["hasil_kg"]["correct"],0)
        self.assertEqual(result["fields"]["hasil_kg"]["false_acceptance_count"],1)
        self.assertEqual(result["grade_hasil_pairing"]["correct"],0)
        self.assertEqual(result["sticky_note_detection"]["status"],"NOT_EVALUABLE")
        self.assertEqual(result["row_detection"]["status"],"NOT_EVALUABLE")
        self.assertEqual(result["block_detection"]["status"],"NOT_EVALUABLE")
        self.assertGreater(result["not_evaluable_fields"],0)

    def test_capture_mismatch_or_unavailable(self):
        self.submit(1)
        self.submit(2)
        self.assertEqual(self.client.get(self.url+"/ocr").json()["status"],"NOT_EVALUABLE")
        folder=self.create_capture()
        (folder/"rgb.png").write_bytes(b"SYNTHETIC corrupt")
        self.assertEqual(self.client.get(self.url+"/ocr").json()["error"],"CAPTURE_VARIANT_MISMATCH")

    def test_exports_audit_append_only_and_source_immutable(self):
        source=self.root/"assets"/f"{FIRST}.png"
        before=source.read_bytes()
        self.assertEqual(self.post(self.url+"/pass/1/draft",self.values(self.work())).status_code,200)
        self.submit(1)
        self.submit(2)
        self.assertEqual(self.finalize().status_code,200)
        output=self.client.get(self.url+"/export/annotations").json()
        self.assertFalse(output["independent_annotators"])
        self.assertFalse(output["holdout_eligible"])
        self.assertEqual(output["methodology"],"SINGLE_REVIEWER_REPEAT_PASS")
        store=Research(self.root,"synthetic-reviewer")
        self.assertTrue(index_review(output,store.assets))
        self.assertIn("raw_transcription",self.client.get(self.url+"/export/fields").text)
        self.assertEqual(self.client.get(self.url+"/export/sha256").json()["source_sha256"],sha256(before).hexdigest())
        events=self.client.get(self.url+"/audit").json()["events"]
        self.assertEqual([entry["kind"] for entry in events],["draft","submit","submit","final"])
        with store.db() as db:
            import sqlite3
            with self.assertRaises(sqlite3.IntegrityError):
                db.execute("DELETE FROM events")
        self.assertEqual(source.read_bytes(),before)

    def test_source_hash_drift_blocks_operations(self):
        state=self.work()
        source=self.root/"assets"/f"{FIRST}.png"
        source.write_bytes(b"changed synthetic source")
        self.assertEqual(self.client.get(self.url+"/source").json()["error"],"SOURCE_SHA256_MISMATCH")
        self.assertEqual(self.post(self.url+"/pass/1/submit",self.values(state)).json()["error"],"SOURCE_SHA256_MISMATCH")

    def test_holdout_not_opened_and_same_chain_split_protected(self):
        other=self.root.parent/"isolated"
        manifest=build_demo(other)
        first=manifest["documents"][0]
        second=deepcopy(first)
        second["physical_document_id"]="locked-sheet"
        second["split"]="holdout"
        second["images"][0]["image_id"]="locked-asset-1"
        second["images"][1]["image_id"]="locked-asset-2"
        for image in second["images"]:
            image["asset_sha256"]="0"*64
            image["relative_path"]="unreadable-holdout.png"
        manifest["documents"].append(second)
        path=other/"manifest.json"
        path.write_text(json_text(manifest),encoding="utf-8")
        with self.assertRaisesRegex(ValueError,"TRANSACTION_CHAIN_LEAKAGE"):
            build_app(other,"tester")
        second["split_group_id"]="locked-group"
        second["images"][0]["asset_sha256"]=first["images"][0]["asset_sha256"]
        path.write_text(json_text(manifest),encoding="utf-8")
        with self.assertRaisesRegex(ValueError,"LOCKED_SPLIT_DUPLICATE"):
            build_app(other,"tester")
        second["images"][0]["asset_sha256"]="0"*64
        path.write_text(json_text(manifest),encoding="utf-8")
        with TestClient(build_app(other,"tester"),base_url=URL,client=("127.0.0.1",5000)) as client:
            self.assertEqual(len(client.get("/api/queue").json()["items"]),2)
            self.assertEqual(client.get("/api/images/locked-asset-1/source").status_code,404)
            self.assertNotIn("locked-asset",client.get("/api/export/manifest").text)

    def test_local_only_origin_and_production_routes_absent(self):
        with TestClient(self.app,base_url=URL,client=("198.51.100.6",5000)) as remote:
            self.assertEqual(remote.get("/").status_code,403)
        self.assertEqual(self.client.get("/",headers={"Host":"example.invalid"}).status_code,403)
        self.assertEqual(self.client.post(self.url+"/pass/1/submit",json={}).status_code,403)
        denied=self.client.post(self.url+"/pass/1/submit",json={},
                                 headers={"Origin":"https://example.invalid","X-Lab-Token":self.token})
        self.assertEqual(denied.status_code,403)
        for route in ("/approve","/api/stock","/documents/approve","/webhook/whatsapp"):
            self.assertEqual(self.post(route,{}).status_code,404)

    def test_variant_work_reuses_cache_without_changing_source(self):
        source=self.root/"assets"/f"{FIRST}.png"
        before=source.read_bytes()
        a=self.post(self.url+"/variants",{"workers":1})
        b=self.post(self.url+"/variants",{"workers":2})
        self.assertEqual(a.status_code,200,a.text)
        self.assertEqual(b.status_code,200,b.text)
        self.assertEqual(a.json()["variant_cache"],"MISS")
        self.assertEqual(b.json()["variant_cache"],"HIT")
        self.assertEqual(len(b.json()["variants"]),10)
        self.assertEqual(source.read_bytes(),before)


if __name__ == "__main__":
    unittest.main()
