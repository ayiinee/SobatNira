"""SYNTHETIC fixtures for the PR-05D private workflow."""

import importlib.util
import unittest

if importlib.util.find_spec("numpy") is None or importlib.util.find_spec("cv2") is None:
    raise unittest.SkipTest("Lab tests need the OCR extra: uv run --locked --extra paddle")

from copy import deepcopy
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import sys
import unittest
from unittest.mock import patch

import cv2
import numpy as np
from PIL import Image, ImageDraw, PngImagePlugin

from ocr_lab_images import point
from pr05b_dataset import read, validate_inventory
from pr05d_annotations import SPACE, evidence_for, plan_keys
from pr05d_dataset import fingerprint, gate, write_private
from pr05d_intake import CONDITIONS, VERSION, DatasetError, inventory
from pr05d_preprocess import prepare, runtime_versions

STAMP = "2026-11-26T10:00:00+07:00"
LATER = "2026-11-26T11:00:00+07:00"
SIZE = (280, 220)


class FieldDatasetTests(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.assets = self.root/"assets"
        self.assets.mkdir()

    def image(self, image_id, *, fill="#ecdaad", comp=6, tilt=False, metadata=None, colored=True):
        raster = Image.new("RGB",SIZE,"#434343" if tilt else "white")
        draw = ImageDraw.Draw(raster)
        draw.rectangle((24,25,248,190),fill=fill)
        if colored:
            draw.rectangle((32,45,85,90),fill="#edba41")
        for n in (45,75,105,135,165):
            draw.line((28,n,242,n),fill="black",width=2)
        draw.text((96,50),"SYNTHETIC",fill="black")
        if tilt:
            matrix = cv2.getPerspectiveTransform(np.float32(((24,25),(248,25),(248,190),(24,190))),
                      np.float32(((58,40),(242,26),(263,189),(18,198))))
            raster = Image.fromarray(cv2.warpPerspective(np.asarray(raster),matrix,SIZE,borderValue=(63,64,63)))
        filename = f"{image_id}.png"
        target = self.assets/filename
        raster.save(target,compress_level=comp,pnginfo=metadata)
        return {"image_id":image_id,"relative_path":filename,"asset_sha256":sha256(target.read_bytes()).hexdigest(),
                "format":"PNG","image_dimensions":list(SIZE),"permission_status":"AUTHORIZED_LOCAL_RESEARCH",
                "permission_ref":"test-permission","anonymization_review":"test-anonymization",
                "anonymization_status":"VERIFIED_ANONYMIZED","conditions":dict.fromkeys(CONDITIONS,"synthetic"),
                "ingestion_timestamp":STAMP}

    def document(self, name="sheet", *, kind="PRODUCTION_NOTE", split="holdout", group="chain", image=None):
        photo = image or self.image(name)
        return {"physical_document_id":name,"document_type":kind,"split":split,"split_group_id":group,
                "data_scope":"prospective_authorized_real","images":[photo],"related_receipts":[],
                "submissions":[{"image_id":photo["image_id"],"submission_id":f"{name}-s1","revision_id":"r1",
                                "revision_order":1,"parent_revision_id":None,"ingestion_timestamp":STAMP}]}

    def manifest(self, *docs):
        plan = [{"image_id":im["image_id"],"blocks":{"block":["row1","row2"]} if doc["document_type"]=="PRODUCTION_NOTE" else {}}
                for doc in docs for im in doc["images"] if doc["document_type"]!="SUPPORTING_DOCUMENT"]
        return {"dataset_version":VERSION,"documents":list(docs),"annotation_plan":plan,"similarity_reviews":[],
                "review_assignment":{"reviewer_a_id":"reviewer-A","reviewer_b_id":"reviewer-B",
                    "separation_verified":True,"separation_check_ref":"synthetic-access-check","checked_at":STAMP}}

    def reviews(self, manifest):
        _, images, _, _ = inventory(manifest,self.assets)
        expected, _ = plan_keys(manifest,images)
        result=[]
        for role in ("A","B"):
            rid=f"reviewer-{role}"
            records=[]
            for image,scope,block,row,fld in sorted(expected,key=str):
                base_y = .20 if row=="row1" else .52
                box = {"row_boundary":[.15,base_y,.7,.20],"grade":[.50,base_y+.03,.08,.04],
                       "hasil_kg":[.68,base_y+.03,.08,.04]}.get(fld)
                value = 25 if fld=="hasil_kg" else "AP" if fld=="grade" else None
                records.append({"image_id":image,"source_sha256":images[image]["asset_sha256"],"scope":scope,
                           "block_id":block,"row_id":row,"field":fld,"claimed_block_id":block,"claimed_row_id":row,
                           "status":"VERIFIED" if box else "UNVERIFIED","source_bbox":box,
                           "raw_transcription":str(value) if value is not None else None,"normalized_value":value,
                           "coordinate_space":SPACE,"evidence_reference":evidence_for(images[image]),
                           "annotator_id":rid,"annotation_timestamp":STAMP})
            result.append({"dataset_version":VERSION,"role":role,"reviewer_id":rid,"source_only":True,
                         "blind_to_peer":True,"blind_to_ocr":True,"annotations":records})
        return result

    @staticmethod
    def field(review, name, row="row1"):
        return next(record for record in review["annotations"] if record["field"]==name and record["row_id"]==row)

    def approve(self, manifest, first, second, decisions=None):
        return {"risk_owner_id":"test-owner","approved_at":LATER,"approval_reference":"test-approval",
                "dataset_fingerprint":fingerprint(manifest,first,second,decisions),
                "dataset_requirements":{"production_documents":1,"receiving_documents":0,
                    "production_revision_documents":0,"verified_grade_hasil_pairs":1},
                "field_thresholds":dict.fromkeys(("grade","hasil_kg","grade_hasil_pair"),"synthetic-policy"),
                "false_acceptance_policy":{"test":"presence-only"}}

    def test_empty_manifest_is_blocked_without_approval(self):
        report = gate(self.manifest(),self.assets)
        self.assertEqual(report["status"],"BLOCKED_FIELD_DATA")
        self.assertEqual(report["holdout_evaluation"],"NOT_RUN")

    def test_unauthorized_photo_refused(self):
        doc=self.document()
        doc["images"][0]["permission_status"]="UNKNOWN"
        with self.assertRaisesRegex(DatasetError,"PHOTO_NOT_AUTHORIZED"):
            gate(self.manifest(doc),self.assets)

    def test_wrong_sha_refused(self):
        doc=self.document()
        doc["images"][0]["asset_sha256"]="0"*64
        with self.assertRaisesRegex(DatasetError,"SOURCE_SHA256_MISMATCH"):
            gate(self.manifest(doc),self.assets)

    def test_png_embedded_metadata_refused(self):
        info=PngImagePlugin.PngInfo()
        info.add_text("description","SYNTHETIC PRIVATE SENTINEL")
        doc=self.document(image=self.image("sheet",metadata=info))
        with self.assertRaisesRegex(DatasetError,"IMAGE_EMBEDDED_METADATA"):
            gate(self.manifest(doc),self.assets)

    def test_exact_duplicate_same_revision_alias(self):
        doc=self.document()
        img=self.image("duplicate")
        doc["images"].append(img)
        doc["submissions"].append({**doc["submissions"][0],"image_id":"duplicate","submission_id":"alias"})
        report=gate(self.manifest(doc),self.assets)
        self.assertEqual(report["duplicate_findings"][0]["kind"],"EXACT_BYTES")
        self.assertEqual(report["duplicate_findings"][0]["status"],"VERIFIED_ALIAS")

    def test_reencoded_duplicate_same_revision_alias(self):
        doc=self.document()
        img=self.image("reencoded",comp=0)
        self.assertNotEqual(img["asset_sha256"],doc["images"][0]["asset_sha256"])
        doc["images"].append(img)
        doc["submissions"].append({**doc["submissions"][0],"image_id":"reencoded","submission_id":"alias"})
        self.assertEqual(gate(self.manifest(doc),self.assets)["duplicate_findings"][0]["kind"],"EXACT_DECODED_PIXELS")

    def test_encoded_or_decoded_duplicate_conflict_across_split(self):
        doc=self.document()
        other=self.document("other",split="train",group="chain-other",image=self.image("other",comp=0))
        with self.assertRaisesRegex(DatasetError,"DUPLICATE_SPLIT_LEAKAGE"):
            gate(self.manifest(doc,other),self.assets)

    def test_visual_candidates_only_require_human_decision(self):
        doc=self.document()
        other=self.document("other",split="train",group="chain-other",image=self.image("other",fill="#ebd9ac"))
        manifest=self.manifest(doc,other)
        result=gate(manifest,self.assets)
        self.assertEqual(result["status"],"PENDING_DUPLICATE_REVIEW")
        self.assertEqual(result["duplicate_findings"][0]["kind"],"VISUAL_CANDIDATE")
        self.assertEqual(set(result["documents"]),{"sheet","other"})
        manifest["similarity_reviews"]=[{"image_ids":["other","sheet"],"decision":"DISTINCT_PHYSICAL_DOCUMENTS",
            "reviewer_id":"test-supervisor","review_reference":"test-source-check","reviewed_at":LATER,
            "pixel_sha256":[result["assets"][k]["pixel_sha256"] for k in ("other","sheet")]}]
        self.assertEqual(gate(manifest,self.assets)["duplicate_findings"][0]["status"],"REVIEWED_DISTINCT")

    def test_revisions_in_same_doc_and_parent_scope(self):
        doc=self.document()
        img=self.image("updated",fill="#bfdfc3")
        doc["images"].append(img)
        doc["submissions"].append({"image_id":"updated","submission_id":"s2","revision_id":"r2","parent_revision_id":"r1",
                                    "revision_order":2,"ingestion_timestamp":LATER})
        result=gate(self.manifest(doc),self.assets)
        self.assertEqual(result["holdout_coverage"]["production_revision_documents"],1)
        doc["submissions"][1]["parent_revision_id"]="another-doc"
        with self.assertRaisesRegex(DatasetError,"REVISION_IDENTITY_CONFLICT"):
            gate(self.manifest(doc),self.assets)

    def test_identical_retake_cannot_start_new_revision(self):
        doc=self.document()
        doc["images"].append(self.image("updated",comp=0))
        doc["submissions"].append({"image_id":"updated","submission_id":"s2","revision_id":"r2","parent_revision_id":"r1",
                                    "revision_order":2,"ingestion_timestamp":LATER})
        with self.assertRaisesRegex(DatasetError,"DUPLICATE_REVISION_CONFLICT"):
            gate(self.manifest(doc),self.assets)

    def test_chain_receipt_and_supporting_metadata(self):
        prod=self.document()
        receipt=self.document("receipt",kind="TRUCK_ARRIVAL_NOTE",split="train")
        prod["related_receipts"]=[{"physical_document_id":"receipt","association_review_ref":"test-assertion"}]
        with self.assertRaisesRegex(DatasetError,"TRANSACTION_CHAIN_LEAKAGE"):
            gate(self.manifest(prod,receipt),self.assets)
        support=self.document("support",kind="SUPPORTING_DOCUMENT",split="train",image=self.image("support",fill="#99ffff"))
        support["related_documents"]=[{"physical_document_id":"sheet","association_review_ref":"test-assertion"}]
        prod["related_receipts"]=[]
        with self.assertRaisesRegex(DatasetError,"TRANSACTION_CHAIN_LEAKAGE"):
            gate(self.manifest(prod,support),self.assets)
        support["split"]="holdout"
        self.assertEqual(gate(self.manifest(prod,support),self.assets)["documents"]["support"]["related_document_ids"],["sheet"])

    def test_same_reviewer_and_declared_visibility_refused(self):
        manifest=self.manifest(self.document())
        a,b=self.reviews(manifest)
        reuse={**deepcopy(a),"role":"B"}
        with self.assertRaisesRegex(DatasetError,"REVIEW_ASSIGNMENT_MISMATCH"):
            gate(manifest,self.assets,a,reuse)
        b["blind_to_peer"]=False
        with self.assertRaisesRegex(DatasetError,"INDEPENDENT_REVIEW_REQUIRED"):
            gate(manifest,self.assets,a,b)

    def test_disagreement_preserves_values_and_claimed_row_for_adjudication(self):
        manifest=self.manifest(self.document())
        a,b=self.reviews(manifest)
        changed=self.field(b,"hasil_kg")
        changed.update(raw_transcription="29",normalized_value=29,claimed_row_id="row2",source_bbox=[.68,.55,.08,.04])
        report=gate(manifest,self.assets,a,b,acceptance=self.approve(manifest,a,b))
        self.assertEqual(report["status"],"PENDING_ADJUDICATION")
        log=report["adjudication_log"][0]
        self.assertEqual(set(log["differences"]),{"raw_transcription","normalized_value","source_bbox","claimed_row_id"})
        self.assertEqual(log["annotator_b"]["normalized_value"],29)
        anno=self.field({"annotations":report["annotations"]},"hasil_kg")
        self.assertEqual((anno["status"],anno["normalized_value"]),("AMBIGUOUS",None))

    def test_explicit_adjudication_can_retain_ambiguity_with_audit(self):
        manifest=self.manifest(self.document())
        a,b=self.reviews(manifest)
        self.field(b,"hasil_kg").update(raw_transcription="27",normalized_value=27)
        record={**self.field(a,"hasil_kg"),"status":"AMBIGUOUS","normalized_value":None,"raw_transcription":None,
                "source_bbox":None,"annotator_id":"adjudicator","adjudicator_id":"adjudicator",
                "annotation_timestamp":LATER,"adjudication_reason":"synthetic ambiguous"}
        decision={"dataset_version":VERSION,"role":"ADJUDICATOR","reviewer_id":"adjudicator","blind_to_ocr":True,
                  "source_only":True,"annotations":[record]}
        report=gate(manifest,self.assets,a,b,decision)
        self.assertEqual(report["status"],"PENDING_OWNER_APPROVAL")
        self.assertEqual(report["adjudication_log"][0]["final"]["status"],"AMBIGUOUS")

    def test_cross_row_grade_hasil_refused(self):
        manifest=self.manifest(self.document())
        a,b=self.reviews(manifest)
        for bundle in (a,b):
            self.field(bundle,"hasil_kg")["source_bbox"]=[.68,.58,.08,.04]
        with self.assertRaisesRegex(DatasetError,"GRADE_HASIL_ROW_EVIDENCE_CONFLICT"):
            gate(manifest,self.assets,a,b)

    def test_bad_bbox_and_missing_evidence(self):
        manifest=self.manifest(self.document())
        a,b=self.reviews(manifest)
        field=self.field(b,"grade")
        old=field["source_bbox"]
        field["source_bbox"]=[.9,.1,.6,.07]
        with self.assertRaisesRegex(DatasetError,"INVALID_SOURCE_BBOX"):
            gate(manifest,self.assets,a,b)
        field["source_bbox"]=old
        del field["evidence_reference"]
        with self.assertRaisesRegex(DatasetError,"INVALID_SOURCE_EVIDENCE"):
            gate(manifest,self.assets,a,b)

    def test_gate_needs_approval_bound_to_reviews_and_coverage(self):
        manifest=self.manifest(self.document())
        a,b=self.reviews(manifest)
        acceptance=self.approve(manifest,a,b)
        self.assertEqual(gate(manifest,self.assets,a,acceptance=acceptance)["status"],"PENDING_INDEPENDENT_ANNOTATION")
        self.assertEqual(gate(manifest,self.assets,a,b)["status"],"PENDING_OWNER_APPROVAL")
        tight=deepcopy(acceptance)
        tight["dataset_requirements"]["receiving_documents"]=1
        self.assertEqual(gate(manifest,self.assets,a,b,acceptance=tight)["status"],"DATASET_REQUIREMENTS_NOT_MET")
        incomplete=deepcopy(acceptance)
        incomplete["field_thresholds"]["grade"]=None
        with self.assertRaisesRegex(DatasetError,"INVALID_OWNER_REQUIREMENTS"):
            gate(manifest,self.assets,a,b,acceptance=incomplete)
        frozen=gate(manifest,self.assets,a,b,acceptance=acceptance)
        self.assertEqual((frozen["status"],frozen["holdout_evaluation"]),("REFERENCES_FROZEN","NOT_RUN"))
        self.field(a,"grade")["annotation_timestamp"]=LATER
        with self.assertRaisesRegex(DatasetError,"OWNER_APPROVAL_SNAPSHOT_MISMATCH"):
            gate(manifest,self.assets,a,b,acceptance=acceptance)

    def cli(self,*args):
        return subprocess.run([sys.executable,str(Path(__file__).with_name("pr05d_dataset.py")),*map(str,args)],
                              capture_output=True,text=True,check=False)

    def test_privacy_errors_are_only_codes(self):
        doc=self.document()
        doc["images"][0]["relative_path"]="SYNTHETIC-sensitive-person-01234.png"
        source=self.root/"test-input.json"
        write_private(source,self.manifest(doc))
        result=self.cli("validate",source,self.root/"report.json","--asset-root",self.assets)
        self.assertEqual(result.returncode,2)
        self.assertEqual(result.stderr.strip(),"INVALID_INVENTORY")
        self.assertNotIn("01234",result.stdout+result.stderr)
        self.assertNotIn(str(self.root),result.stdout+result.stderr)
        typo=self.cli("SYNTHETIC-sensitive-unused-01234")
        self.assertEqual(typo.stderr.strip(),"INVALID_COMMAND_ARGUMENTS")

    def test_role_packets_are_separate_and_do_not_export_ground_truth(self):
        doc=self.document()
        manifest=self.root/"manifest.json"
        write_private(manifest,self.manifest(doc))
        for role in ("A","B"):
            folder=self.root/role
            result=self.cli("packet",manifest,folder,"--asset-root",self.assets,"--role",role)
            self.assertEqual(result.returncode,0,result.stderr)
            form=read(folder/"review.json")
            self.assertEqual(form["role"],role)
            self.assertEqual(form["reviewer_id"],f"reviewer-{role}")
            self.assertTrue(all(item["annotator_id"]==f"reviewer-{role}" for item in form["annotations"]))
            self.assertTrue(all(item["raw_transcription"] is None for item in form["annotations"]))
            image=read(folder/"sources.json")["sheet"]
            self.assertEqual(sha256((folder/image["file"]).read_bytes()).hexdigest(),doc["images"][0]["asset_sha256"])

    def test_parallel_and_serial_match_with_source_untouched_and_inverse_mapping(self):
        doc=self.document(split="development",image=self.image("angled",tilt=True))
        _, assets, _, _=inventory(self.manifest(doc),self.assets)
        asset=assets["angled"]
        before=asset["path"].read_bytes()
        serial=prepare(asset,self.root/"serial",workers=1)
        parallel=prepare(asset,self.root/"parallel",workers=3,memory_mib=256)
        self.assertGreaterEqual(parallel["resources"]["effective_workers"],2)
        self.assertLessEqual(parallel["resources"]["estimated_working_bytes"],256*1024*1024)
        self.assertEqual(serial["variants"],parallel["variants"])
        self.assertEqual(asset["path"].read_bytes(),before)
        self.assertTrue(all(row["ocr_status"]=="NOT_RUN" for row in parallel["variants"]))
        geometric=next(row for row in parallel["variants"] if row["method"]=="perspective")
        self.assertEqual(geometric["transform_status"],"APPLIED")
        np.testing.assert_allclose(point(geometric["derived_to_source"],*point(geometric["source_to_derived"],114,90)),
                                   (114,90),atol=1e-9)

    def test_preprocessing_rejects_holdout_and_insufficient_memory(self):
        doc=self.document()
        _, assets, _, _=inventory(self.manifest(doc),self.assets)
        with self.assertRaisesRegex(DatasetError,"PREPROCESSING_TRAIN_DEV_ONLY"):
            prepare(assets["sheet"],self.root/"out",workers=2)
        with self.assertRaisesRegex(DatasetError,"PREPROCESSING_MEMORY_BUDGET_TOO_SMALL"):
            prepare({**assets["sheet"],"split":"train"},self.root/"out",memory_mib=1)
        self.assertFalse((self.root/"out").exists())

    def test_v2_cannot_bypass_gate_with_older_entrypoint(self):
        with self.assertRaisesRegex(ValueError,"Use the PR-05D gate"):
            validate_inventory(self.manifest(),self.assets)

    def test_cli_prepare_and_validate_publish_only_private_outputs(self):
        doc=self.document(split="train")
        manifest=self.root/"manifest.json"
        write_private(manifest,self.manifest(doc))
        summary=self.root/"validation.json"
        result=self.cli("validate",manifest,summary,"--asset-root",self.assets)
        self.assertEqual((result.returncode,result.stdout.strip()),(0,"BLOCKED_FIELD_DATA"))
        self.assertTrue(read(summary)["assets"]["sheet"]["pixel_sha256"])
        lab=self.root/"lab"
        result=self.cli("prepare",manifest,lab,"--asset-root",self.assets,
                        "--image-id","sheet","--workers","2","--memory-mib","256")
        self.assertEqual((result.returncode,result.stdout.strip()),(0,"PASS"))
        self.assertEqual(len(read(lab/"variants.json")["variants"]),10)
        denied=self.cli("validate",manifest,self.assets/"source.png","--asset-root",self.assets)
        self.assertEqual(denied.stderr.strip(),"OUTPUT_MUST_BE_SEPARATE_FROM_SOURCES")

    def test_unverified_review_assignment_locks_holdout_and_packet(self):
        manifest=self.manifest(self.document())
        a,b=self.reviews(manifest)
        del manifest["review_assignment"]
        self.assertEqual(gate(manifest,self.assets,a,b,acceptance=self.approve(manifest,a,b))["status"],
                         "PENDING_REVIEW_ASSIGNMENT")
        path=self.root/"source.json"
        write_private(path,manifest)
        result=self.cli("packet",path,self.root/"A","--asset-root",self.assets,"--role","A")
        self.assertEqual(result.stderr.strip(),"REVIEW_ASSIGNMENT_REQUIRED")
        self.assertFalse((self.root/"A").exists())

    def test_incomplete_fields_and_wrong_coordinate_space_refused(self):
        manifest=self.manifest(self.document())
        a,b=self.reviews(manifest)
        self.field(b,"grade")["coordinate_space"]="DERIVED_IMAGE"
        with self.assertRaisesRegex(DatasetError,"INVALID_SOURCE_EVIDENCE"):
            gate(manifest,self.assets,a,b)
        b["annotations"].remove(self.field(b,"grade"))
        with self.assertRaisesRegex(DatasetError,"INCOMPLETE_INDEPENDENT_ANNOTATION"):
            gate(manifest,self.assets,a,b)

    def test_cache_replays_verified_artifacts_with_current_asset_binding(self):
        _, assets, _, _=inventory(self.manifest(self.document(split="train")),self.assets)
        asset=assets["sheet"]
        cache=self.root/"cache"
        miss=prepare(asset,self.root/"first",workers=1,cache_dir=cache)
        with patch("pr05d_preprocess.recipe",side_effect=AssertionError("cache should not render")):
            hit=prepare({**asset,"image_id":"alias"},self.root/"repeat",workers=3,cache_dir=cache)
        self.assertEqual((miss["variant_cache"],hit["variant_cache"]),("MISS","HIT"))
        self.assertEqual(miss["cache_key"],hit["cache_key"])
        self.assertEqual(len(hit["variants"]),10)
        self.assertTrue(all(item["source_image_id"]=="alias" and item["transform_status"]=="CACHE_REPLAY"
                            for item in hit["variants"]))
        for old,new in zip(miss["variants"],hit["variants"],strict=True):
            self.assertEqual(old["transform_status"],new["original_transform_status"])
            self.assertEqual(old["derived_sha256"],new["derived_sha256"])
            self.assertEqual(old["derived_to_source"],new["derived_to_source"])
        (cache/hit["cache_key"]/"rgb.png").write_bytes(b"synthetic corruption")
        with self.assertRaisesRegex(DatasetError,"PREPROCESSING_CACHE_INVALID"):
            prepare(asset,self.root/"corrupt",workers=1,cache_dir=cache)
        self.assertFalse((self.root/"corrupt").exists())

    def test_cache_invalidates_source_recipe_dependency_and_config(self):
        _, assets, _, _=inventory(self.manifest(self.document(split="train")),self.assets)
        asset=assets["sheet"]
        cache=self.root/"cache"
        baseline=prepare(asset,self.root/"base",workers=1,cache_dir=cache)
        scenarios=(
            patch("pr05d_preprocess.RECIPE_VERSION","synthetic-transform-version"),
            patch("pr05d_preprocess.recipe_fingerprint",return_value={"wrapper":"changed-parameter-code"}),
            patch("pr05d_preprocess.runtime_versions",return_value={**runtime_versions(),"pillow":"changed"}),
            patch.dict("pr05d_preprocess.PNG_OPTIONS",{"compress_level":0}),
        )
        for index, change in enumerate(scenarios):
            with change:
                updated=prepare(asset,self.root/f"updated-{index}",workers=1,cache_dir=cache)
            self.assertEqual(updated["variant_cache"],"MISS")
            self.assertNotEqual(updated["cache_key"],baseline["cache_key"])
        doc=self.document("replacement",split="train",image=self.image("replacement",comp=0))
        _, later, _, _=inventory(self.manifest(doc),self.assets)
        replaced=prepare(later["replacement"],self.root/"changed-source",workers=1,cache_dir=cache)
        self.assertEqual(replaced["variant_cache"],"MISS")
        self.assertNotEqual(replaced["cache_key"],baseline["cache_key"])

    def test_cpu_ceiling_selects_serial_and_failure_publishes_nothing(self):
        _, assets, _, _=inventory(self.manifest(self.document(split="train")),self.assets)
        asset=assets["sheet"]
        before=asset["path"].read_bytes()
        prior=cv2.getNumThreads()
        with patch("pr05d_preprocess.os.process_cpu_count",return_value=1):
            serial=prepare(asset,self.root/"single",workers=4)
        self.assertEqual(serial["resources"]["effective_workers"],1)
        cache=self.root/"cache"
        with patch("pr05d_preprocess.recipe",side_effect=RuntimeError("SYNTHETIC PRIVATE FAILURE")):
            with self.assertRaisesRegex(DatasetError,"^PREPROCESSING_RECIPE_FAILED$"):
                prepare(asset,self.root/"failure",workers=3,cache_dir=cache)
        self.assertEqual(cv2.getNumThreads(),prior)
        self.assertFalse((self.root/"failure").exists())
        self.assertFalse(list(cache.iterdir()))
        self.assertEqual(asset["path"].read_bytes(),before)

    def test_synthetic_cli_smoke_preserves_blind_source_and_audits_resolution(self):
        doc=self.document(split="development")
        manifest=self.manifest(doc)
        manifest_path=self.root/"manifest.json"
        write_private(manifest_path,manifest)
        source=self.assets/doc["images"][0]["relative_path"]
        before=source.read_bytes()
        for role in ("A","B"):
            result=self.cli("packet",manifest_path,self.root/role,"--asset-root",self.assets,"--role",role)
            self.assertEqual(result.returncode,0,result.stderr)
        a,b=self.reviews(manifest)
        self.field(b,"hasil_kg").update(raw_transcription="27",normalized_value=27)
        for role,filled in zip(("A","B"),(a,b),strict=True):
            blank=read(self.root/role/"review.json")
            keys=("image_id","field","source_sha256","scope","block_id","row_id")
            self.assertEqual({tuple(item[key] for key in keys) for item in blank["annotations"]},
                             {tuple(item[key] for key in keys) for item in filled["annotations"]})
            write_private(self.root/role/"completed.json",filled)
        selected={**self.field(a,"hasil_kg"),"annotator_id":"judge","adjudicator_id":"judge",
                  "annotation_timestamp":LATER,"adjudication_reason":"synthetic source inspection"}
        decision={"dataset_version":VERSION,"role":"ADJUDICATOR","reviewer_id":"judge","source_only":True,
                  "blind_to_ocr":True,"annotations":[selected]}
        write_private(self.root/"adjudication.json",decision)
        lab=self.cli("prepare",manifest_path,self.root/"lab","--asset-root",self.assets,"--image-id","sheet",
                     "--cache-dir",self.root/"cache")
        self.assertEqual((lab.returncode,lab.stdout.strip()),(0,"PASS"))
        report=self.root/"validated.json"
        check=self.cli("validate",manifest_path,report,"--asset-root",self.assets,
                       "--review-a",self.root/"A/completed.json","--review-b",self.root/"B/completed.json",
                       "--adjudication",self.root/"adjudication.json")
        self.assertEqual((check.returncode,check.stdout.strip()),(0,"BLOCKED_FIELD_DATA"))
        self.assertEqual(read(report)["adjudication_log"][0]["final"]["normalized_value"],25)
        self.assertEqual(source.read_bytes(),before)


if __name__ == "__main__":
    unittest.main()
