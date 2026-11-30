"""Build both private visualization corpora from existing vectors; no DB writes."""
import argparse, base64, hashlib, json, os, subprocess, tempfile
from collections import Counter
from copy import deepcopy
from pathlib import Path
import numpy as np
from sklearn.decomposition import PCA
from sklearn.cluster import KMeans

ROOT = Path(__file__).resolve().parent
RUNTIME = Path(os.environ.get("POLARIS_PPIS_RUNTIME", ROOT.parents[1]/".private/ppis/runtime"))
PYTHON = str(RUNTIME/".venv/Scripts/python.exe")


def project(metadata, records):
    snapshot = deepcopy(metadata)
    rows = deepcopy(records)
    groups = {}
    for row in rows:
        if row.get("vector") is not None:
            groups.setdefault(row["embedding_revision"], []).append(row)
    edges, clusters, spaces = {}, [], []
    single_vectors = None
    for space_index, (revision, embedded) in enumerate(sorted(groups.items())):
        x = np.asarray([r["vector"] for r in embedded], dtype=np.float64)
        x /= np.linalg.norm(x, axis=1, keepdims=True)
        components = min(3, len(x), x.shape[1])
        variance = 0.0
        if len(x) > 1 and np.any(np.var(x, axis=0)):
            pca = PCA(n_components=components, svd_solver="full")
            pos = pca.fit_transform(x)
            variance = float(np.nan_to_num(pca.explained_variance_ratio_).sum())
        else:
            pos = np.zeros((len(x), components))
        pos = np.pad(pos, ((0,0),(0,3-components)))
        pos = pos / max(float(np.max(np.abs(pos))), 1e-9) * 95
        # Separate independently projected spaces; never imply cross-version distances.
        pos[:,0] += (space_index - (len(groups)-1)/2) * 290
        cluster_count = min(6, max(1, len(x)//8), len(np.unique(x, axis=0)))
        labels = KMeans(n_clusters=cluster_count, random_state=42, n_init=10).fit_predict(x)
        sims = x @ x.T
        offset = len(clusters)
        space_label = "Current PPIS" if revision == metadata["embedding_revision"] else "Stored space " + str(space_index+1)
        spaces.append({"label":space_label,"revision":revision,"count":len(embedded),"variance_explained":variance})
        for i, row in enumerate(embedded):
            row["neighbors"] = [{"id":embedded[int(j)]["id"],"cosine":round(float(sims[i,j]),5)}
                for j in np.argsort(-sims[i]) if int(j)!=i][:5]
            for neighbor in row["neighbors"][:3]:
                if neighbor["cosine"] >= 0.40:
                    pair = tuple(sorted((row["id"],neighbor["id"])))
                    edges[pair] = {"from":pair[0],"to":pair[1],"relation":"cosine_similarity","inferred":True,"cosine":neighbor["cosine"]}
            row.update(x=float(pos[i,0]),y=float(pos[i,1]),z=float(pos[i,2]),
                cluster=int(labels[i])+offset,embedding_space=space_label)
        counts = Counter(int(v) for v in labels)
        for label in sorted(counts):
            clusters.append({"id":label+offset,"label":space_label+" · cluster "+str(label+1),"size":counts[label],
                "center_id":embedded[int(np.flatnonzero(labels==label)[0])]["id"]})
        assert np.isfinite(pos).all()
        if len(groups)==1:
            quant=np.clip(np.rint(x*127),-127,127).astype(np.int8)
            single_vectors={"dims":x.shape[1],"encoding":"int8-base64","data":base64.b64encode(quant.tobytes()).decode("ascii")}
    for i,row in enumerate(rows):
        row.pop("vector",None)
        row["number"]=f"Memory {i+1:03d}"
        row["embedded"]="x" in row
        row.setdefault("neighbors",[])
    document_edges=[]
    documents={}
    for row in rows:
        if row.get("document"):
            documents.setdefault(row["document"],[]).append(row["id"])
    for members in documents.values():
        document_edges.extend({"from":members[0],"to":member,"relation":"same_document"} for member in members[1:])
    positioned=sum(r["embedded"] for r in rows)
    snapshot.update(records=rows,projection="PCA",embedding_spaces=spaces,
        variance_explained=spaces[0]["variance_explained"] if len(spaces)==1 else None,
        positioned=positioned,unpositioned=len(rows)-positioned,clusters=clusters,
        similarity_edges=list(edges.values()),document_edges=document_edges,vectors=single_vectors)
    # The upstream single-space vector API is deliberately absent for mixed spaces.
    ids={r["id"] for r in rows}
    assert len(ids)==len(rows)
    assert all(e["from"] in ids and e["to"] in ids for e in snapshot["similarity_edges"]+document_edges)
    return snapshot


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',type=Path,default=ROOT.parents[1]/'.private/memory-sea')
    output=parser.parse_args().output
    run=subprocess.run([PYTHON,"-B",str(ROOT/"export_snapshot.py")],capture_output=True,text=True,encoding="utf-8",timeout=60)
    if run.returncode:
        raise SystemExit("Database snapshot read failed. No snapshot replaced; private error output withheld.")
    raw=json.loads(run.stdout)
    records=raw.pop("records")
    full=raw.pop("full_records")
    views={"current":project(raw,records),"full":project(raw,full)}
    envelope={"schema":2,"captured_at":raw["captured_at"],"views":views}
    encoded=json.dumps(envelope,ensure_ascii=True,separators=(",",":"),allow_nan=False).replace("<", "\\u003c")
    output.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w",encoding="utf-8",dir=output,delete=False) as capture:
        capture.write("window.PPIS_SNAPSHOT="+encoded+";\n")
    os.replace(capture.name,output/"snapshot.js")
    summary={"captured_at":raw["captured_at"],"coverage":raw["coverage"],"views":{
        key:{"memories":len(view["records"]),"positioned":view["positioned"],"unpositioned":view["unpositioned"],
            "embedding_spaces":len(view["embedding_spaces"]),"similarity_edges":len(view["similarity_edges"])}
        for key,view in views.items()},"database_writes":0,
        "snapshot_sha256":hashlib.sha256((output/"snapshot.js").read_bytes()).hexdigest()}
    (output/"verification.json").write_text(json.dumps(summary,indent=2),encoding="utf-8")
    print(json.dumps(summary))

if __name__ == "__main__":
    main()
