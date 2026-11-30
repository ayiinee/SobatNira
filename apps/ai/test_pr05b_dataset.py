import copy
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from pr05b_dataset import experiment_reference, expected_keys, freeze, validate_inventory


class DatasetTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def image(self, image_id, body):
        rel = f"{image_id}.png"
        (self.root / rel).write_bytes(body)
        return {"image_id": image_id, "relative_path": rel, "asset_sha256": sha256(body).hexdigest(),
                "format": "PNG", "permission_ref": "synthetic-permission",
                "anonymization_review": "synthetic-review", "conditions": {"light": "synthetic"}}

    def document(self, doc_id="d1", kind="PRODUCTION_NOTE", split="holdout"):
        image = self.image(doc_id + "-image", doc_id.encode())
        return {"physical_document_id": doc_id, "document_type": kind, "data_scope": "prospective_authorized_real",
                "split": split, "images": [image], "related_receipts": [],
                "submissions": [{"submission_id": doc_id + "-s1", "image_id": image["image_id"], "revision_id": "r1",
                                 "revision_order": 1, "parent_revision_id": None}]}

    def review(self, manifest, who):
        _, assets = validate_inventory(manifest, self.root)
        keys, _ = expected_keys(manifest["annotation_plan"], assets)
        annotations = []
        for image, scope, block, row, field in sorted(keys):
            value = "AP" if field == "grade" else 25 if field == "hasil_kg" else None
            bbox = {"row_boundary": [.1, .2, .7, .1], "grade": [.5, .21, .06, .03],
                    "hasil_kg": [.65, .21, .09, .03]}.get(field)
            annotations.append({"image_id": image, "source_sha256": assets[image]["asset_sha256"], "scope": scope,
                                "block_id": block, "row_id": row, "field": field,
                                "status": "VERIFIED" if bbox else "UNVERIFIED",
                                "source_bbox": bbox, "raw_transcription": str(value) if value is not None else None,
                                "normalized_value": value})
        return {"reviewer_id": who, "source_only": True, "blind_to_peer": True, "blind_to_ocr": True,
                "annotations": annotations}

    def manifest(self, *docs, blocks=None):
        return {"documents": list(docs), "annotation_plan": [
            {"image_id": doc["images"][0]["image_id"], "blocks": (blocks or {}) if doc["document_type"] == "PRODUCTION_NOTE"
             else {}} for doc in docs]}

    def test_manifest_empty_is_blocked(self):
        self.assertEqual(freeze(self.manifest(), self.root)["status"], "BLOCKED_FIELD_DATA")

    def test_unsigned_relation_metadata_missing(self):
        production, receipt = self.document(), self.document("receipt", "TRUCK_ARRIVAL_NOTE")
        production["related_receipts"] = [{"physical_document_id": "receipt"}]
        with self.assertRaisesRegex(ValueError, "association review"):
            validate_inventory(self.manifest(production, receipt), self.root)

    def test_receipt_relation_and_split(self):
        production, receipt = self.document(), self.document("receipt", "TRUCK_ARRIVAL_NOTE")
        production["related_receipts"] = [{"physical_document_id": "receipt", "association_review_ref": "private-check"}]
        outcome = freeze(self.manifest(production, receipt), self.root)
        self.assertEqual(outcome["receipt_to_production"], {"receipt": ["d1"]})
        receipt["split"] = "train"
        with self.assertRaisesRegex(ValueError, "same split"):
            validate_inventory(self.manifest(production, receipt), self.root)

    def test_replay_and_revision_identity(self):
        doc = self.document()
        initial = doc["submissions"][0]
        doc["submissions"].append({**initial, "submission_id": "alias"})
        image = self.image("changed-photo", b"new raster")
        doc["images"].append(image)
        new = {"image_id": image["image_id"], "submission_id": "s2", "revision_id": "r2",
               "revision_order": 2, "parent_revision_id": "r1"}
        doc["submissions"].append(new)
        _, images = validate_inventory(self.manifest(doc), self.root)
        self.assertEqual(images["changed-photo"]["physical_document_id"], "d1")
        new["parent_revision_id"] = "external-parent"
        with self.assertRaisesRegex(ValueError, "Parent revision"):
            validate_inventory(self.manifest(doc), self.root)

    def test_exact_duplicate_in_two_documents_and_sha_mismatch(self):
        a, b = self.document("a"), self.document("b")
        b["images"][0] = self.image("b-image", b"a")
        with self.assertRaisesRegex(ValueError, "exact duplicate"):
            validate_inventory(self.manifest(a, b), self.root)
        b["images"][0]["asset_sha256"] = "0" * 64
        with self.assertRaisesRegex(ValueError, "Asset hash"):
            validate_inventory(self.manifest(b), self.root)

    def test_privacy_path_restrictions(self):
        doc = self.document()
        doc["images"][0]["relative_path"] = "../outside.png"
        with self.assertRaisesRegex(ValueError, "private asset directory"):
            validate_inventory(self.manifest(doc), self.root)
        inside = self.root / "git-checkout"
        inside.mkdir()
        (inside / ".git").touch()
        with self.assertRaisesRegex(ValueError, "outside Git"):
            validate_inventory(self.manifest(), inside)

    def test_review_gates_and_different_document_fields(self):
        production, receipt = self.document(), self.document("receipt", "TRUCK_ARRIVAL_NOTE")
        manifest = self.manifest(production, receipt, blocks={"b1": ["row1"]})
        a, b = self.review(manifest, "a"), self.review(manifest, "b")
        self.assertEqual(freeze(manifest, self.root, a)["status"], "PENDING_INDEPENDENT_ANNOTATION")
        with self.assertRaisesRegex(ValueError, "blind independent"):
            freeze(manifest, self.root, a, a)
        report = freeze(manifest, self.root, a, b)
        self.assertEqual(report["status"], "PENDING_OWNER_THRESHOLDS")
        self.assertTrue(report["grade_hasil_pairs"][0]["pair_verified"])
        self.assertIn("arrival_date", {r["field"] for r in a["annotations"] if r["image_id"] == "receipt-image"})
        with self.assertRaisesRegex(ValueError, "excluded"):
            experiment_reference(report, "d1-image")
        # Synthetic policy presence only. No thresholds for the real dataset are set.
        acceptance = {"risk_owner_id": "test-only", "approved_at": "2026-11-26T08:00:00+07:00",
                      "dataset_requirements": {"example": "synthetic"},
                      "field_thresholds": {"example": "synthetic"},
                      "false_acceptance_policy": {"example": "synthetic"}}
        invalid = {**acceptance, "approved_at": "unknown"}
        self.assertEqual(freeze(manifest, self.root, a, b, acceptance=invalid)["status"], "PENDING_OWNER_THRESHOLDS")
        self.assertEqual(freeze(manifest, self.root, a, b, acceptance=acceptance)["status"], "REFERENCES_FROZEN")

    def test_adjudication_and_cross_row_evidence(self):
        manifest = self.manifest(self.document(split="development"), blocks={"b1": ["row1"]})
        a = self.review(manifest, "a")
        b = copy.deepcopy(a)
        b["reviewer_id"] = "b"
        wrong = next(item for item in b["annotations"] if item["field"] == "hasil_kg")
        wrong["source_bbox"] = [.65, .61, .09, .03]
        ambiguous = freeze(manifest, self.root, a, b)
        selected = next(r for r in ambiguous["annotations"] if r["field"] == "hasil_kg")
        self.assertEqual((selected["status"], selected["normalized_value"]), ("AMBIGUOUS", None))
        self.assertFalse(ambiguous["grade_hasil_pairs"][0]["pair_verified"])
        explicit = {"annotations": [{**wrong, "adjudicator_id": "third", "adjudication_reason": "Synthetic cross-row box"}]}
        report = freeze(manifest, self.root, a, b, explicit)
        self.assertFalse(report["grade_hasil_pairs"][0]["pair_verified"])
        exported = experiment_reference(report, "d1-image")
        self.assertEqual([row["row_id"] for row in exported["rows"]], ["row1"])
        self.assertFalse(exported["grade_hasil_pairs"][0]["pair_verified"])

    def test_duplicate_and_incomplete_annotations_rejected(self):
        manifest = self.manifest(self.document(), blocks={"b1": ["row1"]})
        a, b = self.review(manifest, "a"), self.review(manifest, "b")
        b["annotations"].append(b["annotations"][0])
        with self.assertRaisesRegex(ValueError, "Duplicate physical field"):
            freeze(manifest, self.root, a, b)
        del b["annotations"][0:2]
        with self.assertRaisesRegex(ValueError, "complete"):
            freeze(manifest, self.root, a, b)


if __name__ == "__main__":
    unittest.main()

