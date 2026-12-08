"""Leakage-safe retraining of the CrashAlert classifier + export for the runtime.

Fixes vs. the notebook (see ml/REVIEW.md):
  * block/group split instead of random row split (neighbouring sensor rows are near-duplicates)
  * orientation-invariant features (magnitudes + trailing-window stats) - works with any phone mounting
  * threshold chosen on out-of-fold predictions (recall target), test set touched exactly once
  * reports false-alarm rate per hour of driving, the metric that matters for a crash detector

    python ml/train_hgb_v2.py --csv FinalDatasetCsv.csv --acc-unit ms2 --gyro-unit deg --hz 50
"""
import argparse, json, os, joblib, numpy as np, pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.model_selection import GroupKFold, GroupShuffleSplit
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import (average_precision_score, confusion_matrix, f1_score,
                             precision_recall_curve, precision_score, recall_score, roc_auc_score)
from export_hgb import export_bundle

def build(df, W, acc_unit, gyro_unit):
    a = df[["Acc X", "Acc Y", "Acc Z"]].to_numpy(float); g = df[["gyro_x", "gyro_y", "gyro_z"]].to_numpy(float)
    X = pd.DataFrame(index=df.index)
    for n, s in (("acc_mag", pd.Series(np.linalg.norm(a, axis=1), index=df.index)),
                 ("gyro_mag", pd.Series(np.linalg.norm(g, axis=1), index=df.index))):
        d = s.diff().fillna(0); r = s.rolling(W, min_periods=1)
        X[n] = s; X[n + "_diff"] = d
        X[f"rmax_{n}_{W}"] = r.max(); X[f"rstd_{n}_{W}"] = r.std().fillna(0); X[f"rmean_{n}_{W}"] = r.mean()
        X[f"rpk_{n}_{W}"] = d.abs().rolling(W, min_periods=1).max()
    return X

def metrics(y, p, th, hz):
    pred = (p >= th).astype(int); tn, fp, fn, tp = confusion_matrix(y, pred, labels=[0, 1]).ravel()
    neg_hours = (y == 0).sum() / hz / 3600
    return dict(threshold=float(th), precision=float(precision_score(y, pred, zero_division=0)),
                recall=float(recall_score(y, pred)), f1=float(f1_score(y, pred)), fpr=float(fp / max(1, fp + tn)),
                roc_auc=float(roc_auc_score(y, p)), pr_auc=float(average_precision_score(y, p)),
                false_positive_rows_per_hour=float(fp / max(neg_hours, 1e-9)), tp=int(tp), fp=int(fp), tn=int(tn), fn=int(fn))

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--csv", required=True); ap.add_argument("--out", default="ml/out")
    ap.add_argument("--acc-unit", default="ms2"); ap.add_argument("--gyro-unit", default="deg")
    ap.add_argument("--hz", type=float, default=50); ap.add_argument("--window", type=int, default=25)
    ap.add_argument("--block", type=int, default=500, help="rows per contiguous block (group)")
    ap.add_argument("--recall-target", type=float, default=0.95)
    a = ap.parse_args(); os.makedirs(a.out, exist_ok=True)

    df = pd.read_csv(a.csv).reset_index(drop=True)          # keep time order; do NOT drop_duplicates on a time series
    X = build(df, a.window, a.acc_unit, a.gyro_unit); y = df["label"].to_numpy(int); groups = np.arange(len(df)) // a.block
    tr, te = next(GroupShuffleSplit(1, test_size=0.2, random_state=42).split(X, y, groups))
    Xtr, ytr, gtr = X.iloc[tr], y[tr], groups[tr]
    sc = StandardScaler().fit(Xtr); Z = sc.transform(Xtr)

    grid = [dict(learning_rate=lr, max_depth=d, max_iter=it, min_samples_leaf=msl, l2_regularization=l2)
            for lr, d, it, msl, l2 in [(.05, 4, 150, 40, 1.0), (.05, 6, 200, 40, 1.0), (.1, 4, 120, 80, 5.0)]]
    cv = GroupKFold(5); best = None
    for prm in grid:
        oof = np.zeros(len(ytr))
        for i, j in cv.split(Z, ytr, gtr):
            m = HistGradientBoostingClassifier(class_weight="balanced", random_state=42, **prm).fit(Z[i], ytr[i])
            oof[j] = m.predict_proba(Z[j])[:, 1]
        s = average_precision_score(ytr, oof); print(prm, "OOF PR-AUC", round(s, 4))
        if best is None or s > best[0]: best = (s, prm, oof)
    _, prm, oof = best
    pr, rc, th = precision_recall_curve(ytr, oof)
    ok = np.where(rc[:-1] >= a.recall_target)[0]
    thr = float(th[ok[np.argmax(pr[:-1][ok])]]) if len(ok) else float(th[np.argmax(2 * pr[:-1] * rc[:-1] / (pr[:-1] + rc[:-1] + 1e-9))])

    model = HistGradientBoostingClassifier(class_weight="balanced", random_state=42, **prm).fit(Z, ytr)
    res = dict(params=prm, window=a.window, block_rows=a.block, n_train=int(len(tr)), n_test=int(len(te)),
               train_oof=metrics(ytr, oof, thr, a.hz),
               test=metrics(y[te], model.predict_proba(sc.transform(X.iloc[te]))[:, 1], thr, a.hz))
    json.dump(res, open(f"{a.out}/metrics.json", "w"), indent=2)
    bundle = dict(scaler=sc, model=model, feature_cols=list(X.columns), recommended_threshold=thr)
    joblib.dump(bundle, f"{a.out}/crashalert_hgb_v2.pkl")
    json.dump(export_bundle(bundle, a.acc_unit, a.gyro_unit, a.hz, dict(window=a.window)), open(f"{a.out}/model-hgb.json", "w"), separators=(",", ":"))
    print(json.dumps(res["test"], indent=2)); print("Copy ml/out/model-hgb.json -> public/ and client/public/")
