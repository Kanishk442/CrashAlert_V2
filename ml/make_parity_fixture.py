"""Builds test/fixtures/{model-hgb.test.json,parity.json}: sklearn probabilities vs the JS runtime (SYNTHETIC data)."""
import json, joblib, numpy as np, pandas as pd, sys
sys.path.insert(0, "ml")
from train_hgb_v2 import build
csv, out = sys.argv[1], sys.argv[2]            # synthetic csv, ml output dir
b = joblib.load(f"{out}/crashalert_hgb_v2.pkl"); W = 25
df = pd.read_csv(csv).iloc[:700].reset_index(drop=True)
X = build(df, W, "ms2", "deg"); p = b["model"].predict_proba(b["scaler"].transform(X))[:, 1]
raw = [dict(ax=r["Acc X"], ay=r["Acc Y"], az=r["Acc Z"], gx=r["gyro_x"], gy=r["gyro_y"], gz=r["gyro_z"]) for _, r in df.iterrows()]
json.dump(dict(raw=raw, expected=[dict(i=i, p=float(p[i])) for i in range(W + 2, len(df))]), open("test/fixtures/parity.json", "w"))
import shutil; shutil.copy(f"{out}/model-hgb.json", "test/fixtures/model-hgb.test.json")
