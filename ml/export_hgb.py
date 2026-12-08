"""Export a sklearn HistGradientBoostingClassifier bundle (joblib) to plain JSON that
Node (server) and the browser (client) can evaluate with no Python at runtime.

Bundle format (what your notebook already saves):
    {"scaler": StandardScaler, "model": HistGradientBoostingClassifier,
     "feature_cols": [...], "recommended_threshold": 0.45}

The scaler mean/scale are exported and applied in the runtime exactly as sklearn does, so splits that
fall exactly on a data value behave identically (no float drift).

    python ml/export_hgb.py crashalert_hgb_model.pkl --acc-unit ms2 --gyro-unit deg --hz 50
"""
import argparse, json, joblib, numpy as np

def export_bundle(bundle, acc_unit="ms2", gyro_unit="deg", hz=50, extra=None):
    m, sc, cols = bundle["model"], bundle["scaler"], list(bundle["feature_cols"])
    mean, scale = np.asarray(sc.mean_, float), np.asarray(sc.scale_, float)
    if len(m.classes_) != 2:
        raise SystemExit("Binary classifier expected")
    base = float(np.asarray(m._baseline_prediction).ravel()[0])
    trees = []
    for it in m._predictors:
        nodes = it[0].nodes
        if nodes["is_categorical"].any():
            raise SystemExit("Categorical splits are not supported by the exporter")
        f = np.where(nodes["is_leaf"], -1, nodes["feature_idx"]).astype(int)
        thr = np.where(nodes["is_leaf"], 0.0, nodes["num_threshold"])
        trees.append({
            "f": f.tolist(), "t": thr.tolist(),
            "l": nodes["left"].astype(int).tolist(), "r": nodes["right"].astype(int).tolist(),
            "v": nodes["value"].astype(float).tolist(),
            "m": nodes["missing_go_to_left"].astype(int).tolist(),
        })
    out = {"type": "hgb", "classes": [int(c) for c in m.classes_], "features": cols,
           "baseline": base, "mean": mean.tolist(), "scale": scale.tolist(), "trees": trees,
           "threshold": float(bundle.get("recommended_threshold", 0.5)),
           "units": {"acc": acc_unit, "gyro": gyro_unit}, "hz": hz}
    out.update(extra or {})
    return out

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("pkl"); ap.add_argument("--out", default="public/model-hgb.json")
    ap.add_argument("--acc-unit", choices=["g", "ms2"], default="ms2")
    ap.add_argument("--gyro-unit", choices=["deg", "rad"], default="deg")
    ap.add_argument("--hz", type=float, default=50)
    a = ap.parse_args()
    j = export_bundle(joblib.load(a.pkl), a.acc_unit, a.gyro_unit, a.hz)
    json.dump(j, open(a.out, "w"), separators=(",", ":"))
    print(f"wrote {a.out}: {len(j['trees'])} trees, {len(j['features'])} features, threshold {j['threshold']}")
