"""Safe display projection for a loopback cutover-preflight fixture."""
from datetime import datetime
import json
from pathlib import Path
import re


QUEUES = ("ocr", "reports", "whatsapp", "report_notices", "fcm")
COUNTS = ("queued", "active", "expired", "legacyActive", "legacyExpired", "markedExpired", "unknown", "missingDeadline")


def _count(value):
    if type(value) is not int or not 0 <= value <= 2_147_483_647:
        raise ValueError("Invalid readiness count")
    return value


def load_readiness(path):
    if path is None:
        return None
    source = Path(path)
    if source.stat().st_size > 32 * 1024:
        raise ValueError("Readiness snapshot exceeds size limit")
    data = json.loads(source.read_text(encoding="utf-8"))
    if (not isinstance(data, dict) or type(data.get("schemaVersion")) is not int or data["schemaVersion"] != 1
            or data.get("target") != "fixture"
            or data.get("status") not in ("PASS", "BLOCKED", "FAIL")):
        raise ValueError("Expected a local fixture readiness report")
    timestamp = datetime.fromisoformat(data["checkedAt"])
    if timestamp.tzinfo is None:
        raise ValueError("Readiness snapshot timestamp needs a time zone")
    queues = []
    seen = set()
    for source_queue in data["queues"]:
        name, state = source_queue["name"], source_queue["state"]
        if name not in QUEUES or name in seen or state not in ("PRESENT", "ABSENT", "INCOMPATIBLE"):
            raise ValueError("Unexpected readiness queue")
        seen.add(name)
        queues.append({"name": name, "state": state, **{key: _count(source_queue[key]) for key in COUNTS}})
    digest = data.get("inventorySha256")
    if digest is not None and not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise ValueError("Invalid inventory digest")
    if data.get("readOnly") is not True and (data["status"] == "PASS" or queues):
        raise ValueError("Queue evidence requires a read-only check")
    pending = {key: _count(data["pending"][key]) for key in ("business", "ocr")}
    if data["status"] == "PASS" and (set(QUEUES) != seen or any(pending.values())
            or any(queue["state"] != "PRESENT" or queue["active"] or queue["missingDeadline"] for queue in queues)):
        raise ValueError("Passing readiness snapshot requires all queues")
    return {
        "target": "fixture", "status": data["status"], "checkedAt": timestamp.isoformat(),
        "readOnly": data.get("readOnly") is True, "inventorySha256": digest,
        "index": data["index"] if data.get("index") in ("MATCH", "ABSENT", "CONFLICT", "UNUSABLE") else None,
        "pgVersion": _count(data["pgVersion"]) if data.get("pgVersion") is not None else None,
        "pending": pending, "queues": queues,
        "processInventory": "NOT_RUN", "operationalApproval": "NOT_RUN",
    }
