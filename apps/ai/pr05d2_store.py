"""Private research inventory and append-only single-reviewer state."""
from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
from sqlite3 import connect
from threading import Lock

from pr05b_dataset import contains_center, private_path, valid_bbox
from pr05d_annotations import SPACE, evidence_for, plan_keys, validate_bundle
from pr05d_intake import DatasetError, inventory, required_id, source_bytes

METHODOLOGY = "SINGLE_REVIEWER_REPEAT_PASS"
SOURCE_SCOPES = {"synthetic_control", "retrospective_authorized", "prospective_authorized_real"}
VALUE_FIELDS = {"brix", "isi_kg", "hasil_kg", "net_weight_kg"}
COMPARISON_FIELDS = ("status", "raw_transcription", "normalized_value", "source_bbox", "claimed_block_id", "claimed_row_id")


def now():
    return datetime.now(timezone.utc).isoformat()


def json_text(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False)


def view_scope(photo):
    if photo["data_scope"] == "synthetic_control":
        return "SYNTHETIC"
    if photo["data_scope"] == "retrospective_authorized":
        return "RETROSPECTIVE_DIAGNOSTIC"
    return "DEVELOPMENT" if photo["split"] in {"train", "development"} else "PROSPECTIVE_FIELD"


def require(condition, code):
    if not condition:
        raise DatasetError(code)


class Research:
    def __init__(self, root, reviewer):
        self.root = private_path(root)
        self.reviewer = required_id(reviewer, "INVALID_REVIEWER")
        self.manifest_path = self.child("manifest.json")
        original_bytes = self.manifest_path.read_bytes()
        self.manifest_hash = sha256(original_bytes).hexdigest()
        self.original = json.loads(original_bytes)
        docs = self.original["documents"]
        ids = {doc["physical_document_id"]:doc for doc in docs}
        lock_hashes, image_ids, groups = set(), set(), {}
        require(len(ids) == len(docs), "DUPLICATE_DOCUMENT")
        for doc in docs:
            require(doc["data_scope"] in SOURCE_SCOPES, "INVALID_DATA_SCOPE")
            group = doc["split_group_id"]
            require(groups.setdefault(group, (doc["split"], doc["data_scope"])) == (doc["split"],doc["data_scope"]),
                    "TRANSACTION_CHAIN_LEAKAGE")
            for relation in [*doc.get("related_receipts", []), *doc.get("related_documents", [])]:
                related = ids.get(relation["physical_document_id"])
                require(related and related["split_group_id"] == group, "TRANSACTION_CHAIN_LEAKAGE")
            for item in doc["images"]:
                require(item["image_id"] not in image_ids,"DUPLICATE_IMAGE")
                image_ids.add(item["image_id"])
                if doc["split"] == "holdout":
                    lock_hashes.add(item["asset_sha256"])

        # Holdout metadata is used only as a partition guard. Its paths and bytes are never opened.
        visible = {doc["physical_document_id"]:doc for doc in docs if doc["split"] != "holdout"}
        self.dataset = {**self.original, "documents":list(visible.values()),
                        "annotation_plan":[entry for entry in self.original["annotation_plan"]
                                           if any(im["image_id"] == entry["image_id"] for doc in visible.values() for im in doc["images"])]}
        visible_ids = {im["image_id"] for doc in visible.values() for im in doc["images"]}
        self.dataset["similarity_reviews"] = [r for r in self.original.get("similarity_reviews", [])
                                              if set(r["image_ids"]) <= visible_ids]
        require(not any(im["asset_sha256"] in lock_hashes for doc in visible.values() for im in doc["images"]),
                "LOCKED_SPLIT_DUPLICATE")
        working = deepcopy(self.dataset)
        # Reuse authorization, revision and duplicate validation for the research controls.
        # Their original provenance remains in all lab APIs and exports.
        for doc in working["documents"]:
            doc["data_scope"] = "prospective_authorized_real"
        self.asset_root = self.child("assets")
        _, self.assets, findings, _ = inventory(working, self.asset_root)
        require(not any(r["status"] == "MANUAL_REVIEW" for r in findings), "PENDING_DUPLICATE_REVIEW")
        self.documents = visible
        self.revisions = {}
        for doc in visible.values():
            for submission in doc["submissions"]:
                self.revisions[submission["image_id"]] = submission
                self.assets[submission["image_id"]]["data_scope"] = doc["data_scope"]
        self.plan = {}
        keys, _ = plan_keys(working, self.assets)
        for image, scope, block, row, field in sorted(keys, key=lambda key: tuple(x or "" for x in key)):
            self.plan.setdefault(image, []).append((scope,block,row,field))
        self.database = self.child("research.sqlite3")
        self.capture_root = self.child("captures")
        self.qualities = {}
        self.quality_lock = Lock()
        self.check_manifest()
        with self.db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS lab (id INTEGER PRIMARY KEY CHECK(id=1), manifest TEXT NOT NULL, reviewer TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS events (
                    seq INTEGER PRIMARY KEY, image TEXT NOT NULL, kind TEXT NOT NULL, pass INTEGER,
                    time TEXT NOT NULL, payload TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS research_image_events ON events(image,seq);
                CREATE TRIGGER IF NOT EXISTS lab_prevent_update BEFORE UPDATE ON events
                BEGIN SELECT RAISE(ABORT, 'append only'); END;
                CREATE TRIGGER IF NOT EXISTS lab_prevent_delete BEFORE DELETE ON events
                BEGIN SELECT RAISE(ABORT, 'append only'); END;
            """)
            db.execute("INSERT OR IGNORE INTO lab VALUES (1,?,?)", (self.manifest_hash,self.reviewer))
            require(db.execute("SELECT manifest,reviewer FROM lab WHERE id=1").fetchone() == (self.manifest_hash,self.reviewer),
                    "RESEARCH_STORE_BINDING_MISMATCH")

    @contextmanager
    def db(self, write=False):
        db = connect(self.database, timeout=8)
        try:
            with db:
                if write:
                    db.execute("BEGIN IMMEDIATE")
                yield db
        finally:
            db.close()

    def check_manifest(self):
        require(sha256(self.manifest_path.read_bytes()).hexdigest() == self.manifest_hash, "MANIFEST_CHANGED")

    def child(self, *parts):
        path = private_path(self.root.joinpath(*parts))
        require(path.is_relative_to(self.root), "RESEARCH_PATH_ESCAPE")
        return path

    def asset(self, image):
        require(image in self.assets, "IMAGE_NOT_FOUND")
        return self.assets[image]

    def source(self, image):
        asset = self.asset(image)
        self.check_manifest()
        path = private_path(asset["path"])
        require(path.is_relative_to(self.asset_root),"RESEARCH_PATH_ESCAPE")
        return source_bytes(path, asset["asset_sha256"])

    def events(self, db, image):
        return [{"seq":seq,"kind":kind,"pass":p,"at":at,**json.loads(payload)}
                for seq,kind,p,at,payload in db.execute(
                    "SELECT seq,kind,pass,time,payload FROM events WHERE image=? ORDER BY seq",(image,))]

    def state(self, db, image):
        history = self.events(db,image)
        drafts, submitted, final = {}, {}, None
        for event in history:
            kind = event["kind"]
            if kind == "draft":
                drafts[event["pass"]] = event["annotations"]
            elif kind == "submit":
                submitted[event["pass"]] = event["annotations"]
            elif kind == "final":
                final = event
        phase = "final" if final else "compare" if 2 in submitted else "pass2" if 1 in submitted else "pass1"
        return {"seq":history[-1]["seq"] if history else 0,"phase":phase,"drafts":drafts,
                "submitted":submitted,"final":final,"events":history}

    def meta(self, image):
        asset = self.asset(image)
        meta = self.revisions[image]
        return {"image_id":image,"physical_document_id":asset["physical_document_id"],
                "document_type":asset["document_type"], "revision_id":meta["revision_id"],
                "revision_order":meta["revision_order"],"parent_revision_id":meta.get("parent_revision_id"),
                "sha256":asset["asset_sha256"], "image_dimensions":asset["image_dimensions"],
                "provenance":view_scope(asset),"capture_origin":asset["data_scope"],
                "capture_condition":asset["conditions"],"split":asset["split"],
                "quality_status":self.qualities.get(image,"NOT_ASSESSED"),
                "supporting": image not in self.plan}

    def queue(self):
        self.check_manifest()
        items = []
        with self.db() as db:
            for key in sorted(self.assets):
                state = self.state(db,key)
                waiting = state["phase"] == "compare"
                items.append({"phase":state["phase"],**self.meta(key),
                              "unresolved_discrepancies":sum(bool(row["differences"])
                                  for row in compare(state["submitted"][1],state["submitted"][2])) if waiting else 0})
        return sorted(items,key=lambda item: (item["physical_document_id"],item["revision_order"],item["image_id"]))

    def blank(self, image, scope, block, row, field):
        asset = self.asset(image)
        return {"image_id":image,"source_sha256":asset["asset_sha256"],"scope":scope,"block_id":block,"row_id":row,
                "field":field,"claimed_block_id":block,"claimed_row_id":row,"coordinate_space":SPACE,
                "annotator_id":self.reviewer,"annotation_timestamp":now(),"evidence_reference":evidence_for(asset),
                "raw_transcription":None,"normalized_value":None,"source_bbox":None,"status":"UNVERIFIED"}

    def normalize(self, image, items):
        expected = self.plan.get(image, [])
        require(expected and isinstance(items,list) and len(items) == len(expected), "INCOMPLETE_REVIEW")
        normalized = []
        accepted = {"raw_transcription","normalized_value","source_bbox","status"}
        for key, incoming in zip(expected,items,strict=True):
            require(isinstance(incoming,dict) and set(incoming) <= accepted, "INVALID_REVIEW")
            row = self.blank(image,*key)
            row.update(incoming)
            require(isinstance(row["status"],str), "INVALID_REVIEW")
            for name in ("normalized_value","raw_transcription"):
                val = row[name]
                require(val is None or type(val) in (str,int,float), "INVALID_REVIEW_VALUE")
                if isinstance(val,str):
                    require(len(val) <= 2000, "INVALID_REVIEW_VALUE")
            require(row["raw_transcription"] is None or isinstance(row["raw_transcription"],str), "INVALID_RAW_TEXT")
            if row["field"] in VALUE_FIELDS and row["normalized_value"] is not None:
                require(type(row["normalized_value"]) in (int,float),"NORMALIZED_NUMBER_REQUIRED")
            if row["source_bbox"] is not None:
                require(valid_bbox(row["source_bbox"]), "INVALID_SOURCE_BBOX")
            normalized.append(row)
        validate_bundle({"dataset_version":"pr05d-v1","role":"A","reviewer_id":self.reviewer,
                         "source_only":True,"blind_to_ocr":True,"annotations":normalized},self.assets,"A")
        return normalized

    def add(self, db, image, kind, pass_number, payload):
        return db.execute("INSERT INTO events (image,kind,pass,time,payload) VALUES (?,?,?,?,?)",
                          (image,kind,pass_number,now(),json_text(payload))).lastrowid

    def save(self, image, pass_number, body, submit):
        self.source(image)
        rows = self.normalize(image,body["annotations"])
        with self.db(write=True) as db:
            state = self.state(db,image)
            require(state["phase"] == f"pass{pass_number}", "PASS_LOCKED")
            require(type(body.get("seq")) is int and body["seq"] == state["seq"], "STALE_DRAFT")
            if submit:
                require(not row_conflicts(rows), "GRADE_HASIL_ROW_EVIDENCE_CONFLICT")
            self.source(image)
            seq = self.add(db,image,"submit" if submit else "draft",pass_number,{"annotations":rows})
        return {"seq":seq}

    def work(self, image):
        self.check_manifest()
        self.assess_quality(image)
        meta = self.meta(image)
        with self.db() as db:
            state = self.state(db,image)
        response = {"meta":meta,"seq":state["seq"],"phase":state["phase"],"methodology":METHODOLOGY}
        if state["phase"] in {"pass1","pass2"}:
            active = int(state["phase"][-1])
            # This is the only review payload while either pass remains open.
            response["annotations"] = state["drafts"].get(active) or [self.blank(image,*key) for key in self.plan.get(image,[])]
        else:
            first,second = state["submitted"][1],state["submitted"][2]
            response["comparison"] = compare(first,second)
            response["final"] = state["final"]
        return response

    def assess_quality(self, image):
        from io import BytesIO
        from PIL import Image
        from ocr_image_quality import assess
        with self.quality_lock:
            if image not in self.qualities:
                with Image.open(BytesIO(self.source(image))) as original:
                    self.qualities[image] = assess(original).disposition

    def finalize(self, image, body):
        self.source(image)
        with self.db(write=True) as db:
            state = self.state(db,image)
            require(state["phase"] == "compare" and body.get("seq") == state["seq"], "COMPARISON_LOCKED")
            differences = compare(state["submitted"][1],state["submitted"][2])
            decisions = body.get("decisions")
            require(isinstance(decisions,dict) and set(decisions) == {str(row["index"]) for row in differences if row["differences"]},
                    "ALL_DISCREPANCIES_REQUIRE_DECISIONS")
            resolved, audit = [], []
            for item in differences:
                decision = decisions.get(str(item["index"]))
                selected = dict(item["pass1"])
                if decision is not None:
                    reason, choice = decision.get("reason"),decision.get("choice")
                    require(isinstance(reason,str) and 0 < len(reason.strip()) <= 1000, "DECISION_REASON_REQUIRED")
                    require(choice in {"pass1","pass2","ambiguous"},"INVALID_DECISION")
                    selected = dict(item["pass2"] if choice == "pass2" else item["pass1"])
                    if choice == "ambiguous":
                        selected.update(status="AMBIGUOUS",raw_transcription=None,normalized_value=None,source_bbox=None)
                    audit.append({"index":item["index"],"choice":choice,"reason":reason.strip(),
                                  "source_evidence":selected["evidence_reference"]})
                selected["annotation_timestamp"] = now()
                resolved.append(selected)
            require(not row_conflicts(resolved), "GRADE_HASIL_ROW_EVIDENCE_CONFLICT")
            self.source(image)
            seq = self.add(db,image,"final",None,{"annotations":resolved,"decisions":audit})
        return {"seq":seq}


def compare(first, second):
    result = []
    for index,(a,b) in enumerate(zip(first,second,strict=True)):
        different = [name for name in COMPARISON_FIELDS if a[name] != b[name]]
        a_missing = a["status"] in {"UNVERIFIED","ABSENT"}
        b_missing = b["status"] in {"UNVERIFIED","ABSENT"}
        result.append({"index":index,"pass1":a,"pass2":b,"differences":different,
                       "missing":[p for p,missing in ((1,a_missing),(2,b_missing)) if missing],
                       "row_pair_discrepancy":a["field"] in {"grade","hasil_kg","row_boundary"} and
                            any(key in different for key in ("source_bbox","claimed_block_id","claimed_row_id"))})
    return result


def row_conflicts(rows):
    bounds = [item for item in rows if item["field"] == "row_boundary" and item["status"] == "VERIFIED"]
    conflicts = []
    for item in rows:
        if item["field"] in {"grade","hasil_kg"} and item["status"] == "VERIFIED":
            matches = [(row["block_id"],row["row_id"]) for row in bounds if contains_center(row["source_bbox"],item["source_bbox"])]
            if matches != [(item["block_id"],item["row_id"])]:
                conflicts.append(item["row_id"])
    return conflicts
