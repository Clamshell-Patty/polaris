"""Read current owner PPIS documents and matching existing vectors. Never index."""
import json, math, os, sys
from copy import deepcopy
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
PROJECT = Path(__file__).resolve().parents[2]
RUNTIME = Path(os.environ.get("POLARIS_PPIS_RUNTIME", PROJECT/".private/ppis/runtime"))
sys.path[:0] = [str(PROJECT/"ppis/memory"), str(RUNTIME/"asuna/python")]
from runtime import open_owner_store
from native_documents import NativeDocuments
from semantic import SemanticRecall
from recall import scope_of
from asuna import memory_tiers
from asuna.records import memories, heads

def full_records(current, stored):
    """Union canonical sections and stored records, merging only exact index identities."""
    records = deepcopy(current)
    indexed = {r["memory_id"]: r for r in records}
    merged = 0
    for saved in stored:
        key = saved["_id"]
        if key in indexed:
            indexed[key]["stored_kind"] = saved.get("kind", "unknown")
            indexed[key]["stored_status"] = saved.get("status", "unknown")
            merged += 1
            continue
        kind = saved.get("kind", "unknown")
        text = saved.get("body_markdown") or ""
        if saved.get("status") == "tombstone":
            text = ""  # Do not resurrect erased content in an owner inspection view.
        scope = saved.get("scope_key") or "unmapped"
        vector = saved.get("embedding") or []
        ready = (saved.get("embedding_status") == "READY" and saved.get("embedding_revision")
                 and len(vector) == 768 and all(isinstance(x, (int,float)) and math.isfinite(x) for x in vector) and any(vector))
        source = saved.get("source") or ""
        document = source.split("#",1)[0] if kind == "ppis_document_section" and "#" in source else None
        records.append({"id":"stored:"+key,"memory_id":key,"document":document,"revision":None,
            "title":next((line.strip()[:120] for line in text.splitlines() if line.strip()),kind),
            "text":text,"tier":"Unassigned","scope":scope,"scope_type":"stored",
            "visibility":saved.get("visibility") or "unspecified (owner-only view)",
            "participant":saved.get("character_id") or "unknown","kind":kind,
            "status":saved.get("status") or "unknown",
            "revision_at":saved.get("generated_at") or saved.get("occurred_at") or saved.get("formed_at"),
            "tags":[],"vector":vector if ready else None,
            "embedding_revision":saved.get("embedding_revision") if ready else None})
    assert len({r["id"] for r in records}) == len(records)
    return records, {"stored_records":len(stored), "canonical_sections":len(current),
        "merged_index_records":merged,"additional_canonical_sections":len(current)-merged,
        "stored_kinds":dict(Counter(r.get("kind","unknown") for r in stored))}

def export():
    store = open_owner_store()
    semantic = SemanticRecall(store, "polaris")
    try:
        reader = NativeDocuments(store, "polaris")
        placements = {(r["doc"], r["sid"]): r["place"] for r in memory_tiers.items(store, "polaris").rows()}
        records = []
        excluded = 0
        moment = datetime.now(timezone.utc)
        for slug in sorted(reader.list()):
            revision, doc = reader.read(slug)
            if not doc:
                continue
            sections = doc.get("sections", [])
            corrected = {s.get("corrects") for s in sections if s.get("corrects")}
            stamp = heads.revision(store, revision, fields=["created_at"]) or {}
            for section in sections:
                tags = section.get("tags", [])
                if section["sid"] in corrected or "ppis.archived" in tags:
                    excluded += 1
                    continue
                ref = slug + "#" + section["sid"]
                text = section.get("body", "")
                scope = scope_of(slug, doc, section, store.config.get("legacy_conversations")) or "unmapped"
                inject = memory_tiers.TO_INJECT.get(placements.get((slug, section["sid"])), section.get("inject", "on_demand"))
                critical = "ppis.critical" in tags or slug == "pinned-owner-hard-rules"
                tier = "Mission Critical" if critical else {"always": "First Line", "on_demand": "Second Line", "never": "Third Line"}.get(inject, "Unknown")
                row = {"kind": "current_ppis_section", "id": ref, "document": slug, "revision": revision, "title": section.get("heading") or doc.get("title") or slug,
                    "text": text, "tier": tier, "scope": scope, "scope_type": scope.split(":")[0],
                    "visibility": section.get("visibility", "owner_private"),
                    "participant": next((t.split(":", 1)[1] for t in tags if t.startswith("ppis.interlocutor:")), "legacy_unattributed"),
                    "status": "current", "revision_at": stamp.get("created_at"), "corrects": section.get("corrects"),
                    "tags": tags, "vector": None}
                expiry = next((t.split(":", 1)[1] for t in tags if t.startswith("ppis.expires_at:")), None)
                if expiry:
                    row["expires_at"] = expiry
                    try:
                        at = datetime.fromisoformat(expiry.replace("Z", "+00:00"))
                        row["status"] = "expired state" if at.tzinfo and at <= moment else "time-limited state"
                    except ValueError:
                        row["status"] = "state time unknown"
                key = semantic.key({"ref": ref, "revision": revision, "text": text})
                row["memory_id"] = key
                saved = memories.get(store, key, fields=["embedding", "embedding_status", "embedding_revision", "embedding_opening_chars"],
                    character="polaris", kind="ppis_document_section", status="active")
                if saved and saved.get("embedding_status") == "READY" and saved.get("embedding_revision") == semantic.retrieval.revision:
                    vector = saved.get("embedding", [])
                    if len(vector) == 768 and all(isinstance(x, (int, float)) and math.isfinite(x) for x in vector) and any(vector):
                        row["vector"] = vector
                        row["embedding_revision"] = saved["embedding_revision"]
                        row["embedded_opening_chars"] = saved.get("embedding_opening_chars")
                records.append(row)
        assert len({r["id"] for r in records}) == len(records)
        stored = list(store.collection("memory_units").find({}, sort=[("_id",1)], fields=[
            "kind","status","body_markdown","scope_key","character_id","source","visibility",
            "embedding","embedding_status","embedding_revision","generated_at","occurred_at","formed_at"]))
        full, coverage = full_records(records, stored)
        return {"full_records":full,"coverage":coverage,"captured_at": moment.isoformat(), "database": store.name, "owner": "polaris",
            "model": store.config["embedding"]["model"], "dimensions": 768,
            "embedding_revision": semantic.retrieval.revision, "excluded": excluded,
            "records": records}
    finally:
        semantic.close()
        store.close()

if __name__ == "__main__":
    # Output is captured privately by build_snapshot.py, never printed by the launcher.
    print(json.dumps(export(), ensure_ascii=True, default=str))
