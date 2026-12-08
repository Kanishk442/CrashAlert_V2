# Review of `Crash_Alert_ML.ipynb`

Short version: the notebook is a sound first model, but its reported scores are optimistic, and the saved model could not run anywhere in the app. Both are fixed in this repo (`ml/train_hgb_v2.py`, `ml/export_hgb.py`, `hgb.js`). I could not re-run your training because the Kaggle CSV was not in the upload, so the corrected pipeline is verified on a *synthetic* stand-in only (see "What I verified").

## Problems, most serious first

| # | What the notebook does (cell) | Why it matters | Fix |
|---|---|---|---|
| 1 | `train_test_split(..., stratify=y)` on shuffled rows (cell 6), and `StratifiedKFold` for CV/tuning (cells 7, 9) | Rows come from continuous sensor streams and you add `*_diff` features, so neighbouring rows are near-duplicates. Random splitting puts almost-identical rows in train and test. F1 / ROC-AUC will be inflated, and tuning picks hyper-parameters that memorise recordings. | Split by contiguous blocks (`GroupShuffleSplit`, `GroupKFold`). If the CSV has a recording/session/driver id, group on that instead of fixed blocks. |
| 2 | `"recommended_threshold": 0.45` is a literal in the save cell (cell 10) | The threshold is not derived from validation data anywhere in the notebook, and any sweep that used the test set would also be optimistic. A crash detector's operating point is its most important parameter. | Choose it on out-of-fold predictions for a recall target (e.g. 95%), then touch the test set once. Implemented in `train_hgb_v2.py`. |
| 3 | Final cell hard-codes `fitted_estimators["HistGradientBoosting (Tuned)"]` while cell 9 computes a `winner_name` | If another model wins, the exported model is not the one you evaluated. | Export `winner_model`, or state that HGB is chosen on purpose. |
| 4 | Features are raw axes (`Acc X/Y/Z`, `gyro_x/y/z`) plus their diffs | Raw axes depend on how the phone is mounted, and iOS and Android report opposite signs for `accelerationIncludingGravity`. A model trained on one mounting generalises poorly to others. | Use orientation-invariant features: magnitudes, magnitude diffs, trailing-window max/std/mean/peak-jerk. Done in v2. |
| 5 | `df.drop_duplicates()` (cell 5) on a time series | Identical consecutive readings (a phone lying still) are legitimate samples. Dropping them changes the class balance and breaks `diff()` continuity. | Do not de-duplicate sensor streams. |
| 6 | Units and sample rate are never recorded | The app reads m/s^2 and deg/s at 50-200 Hz. If the CSV is in g or rad/s, or sampled at another rate, `diff` features are scaled wrongly at inference. | `export_hgb.py --acc-unit/--gyro-unit/--hz`; the browser resamples to the model rate (`Recorder`) and converts units (`hgb.js`). **Confirm the dataset's real units**; I could not. |
| 7 | Row-level labels, row-level metrics | A single row is not an event. What matters is false alarms per hour of driving and whether each real crash is caught at least once. | v2 reports false-positive rows per hour; the app also requires the model to fire inside a 1.5 s window. Add event-level recall when you have recording ids. |
| 8 | `joblib` pickle (`.pkl`) | Python-only, sklearn-version-bound, and unloadable by the Node server or the browser. Until now the app used a separate JS MLP trained on synthetic data (`train.py`), so your notebook never affected the app. | `ml/export_hgb.py` writes the trees to JSON; `hgb.js` evaluates them in Node and the browser. |

Smaller notes: permutation importance is computed on the test set (fine for reporting, but do not use it to select features); `f1` as the tuning metric weights precision and recall equally, whereas for crash detection you probably want a recall constraint and then minimal false alarms.

## What I verified (and what I could not)

* **Verified:** the exporter and the JS runtime reproduce sklearn's `predict_proba` on a synthetic recording (>=99.5% of rows within 1e-6, none off by more than 0.05; the rare differences come from pandas' incremental rolling std flipping a split that sits exactly on a data value). `test/hgb.test.js`.
* **Verified:** `train_hgb_v2.py` runs end to end and writes `metrics.json`, the bundle and `model-hgb.json`.
* **Not verified:** any accuracy number on your real data. Numbers printed from the synthetic CSV (`ml/make_synthetic_csv.py`) say nothing about real crashes and must never be quoted.

## To put your real model in the app

```bash
# 1. retrain properly (recommended) -- set the units/rate your CSV really uses
python ml/train_hgb_v2.py --csv FinalDatasetCsv.csv --acc-unit ms2 --gyro-unit deg --hz 50
cp ml/out/model-hgb.json public/model-hgb.json && cp ml/out/model-hgb.json client/public/model-hgb.json

# 2. or export the notebook's existing bundle as-is (raw-axis features)
python ml/export_hgb.py crashalert_hgb_model.pkl --acc-unit ms2 --gyro-unit deg --hz 50
```

If your notebook bundle has feature columns the runtime does not know, the server refuses to load it and lists them (`hgb.js: unsupported()`), rather than silently scoring garbage.
