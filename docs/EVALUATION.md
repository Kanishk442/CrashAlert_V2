# Evaluation (Phase 2)

All numbers below were measured in this repo; the commands to reproduce them are given. Where a number could not be measured (real-world detection accuracy), it says so.

## 1. Alert latency and fan-out (measured)

`loadtest/load.js` connects N phones spread over a 30 km box (each sending telemetry every 2 s), has one report a crash, and records when every phone in range and the admin console receive it. Single laptop-class sandbox, server and 1,000-2,000 clients on the same machine over localhost, OSRM disabled, 5 trials each.

| Clients | Connected | Phones within 5 km | Phones alerted | Alert latency p50 (per trial) | p95 (worst trial) | Max | Admin console |
|---|---|---|---|---|---|---|---|
| 1,000 | 1,000 | 90-94 | **identical set** every trial | 7-16 ms | 16.8 ms | 16.9 ms | 10-17 ms |
| 2,000 | 2,000 | 186-194 | **identical set** every trial | 10-20 ms | 22.7 ms | 22.8 ms | 14-23 ms |

* Fan-out is exact: the phones alerted are precisely the phones within 5 km (geohash cell lookup, then a distance filter). Before this change an alert went to ~65% of all phones.
* Latency stayed roughly flat from 1,000 to 2,000 clients. This is localhost latency without network jitter; real mobile networks add tens to hundreds of ms.
* Not measured: multi-node behaviour (Redis adapter is implemented but untested here), and anything above 2,000 connections.

Reproduce: `RATE_LIMIT=0 NORESPONSE_MS=600000 OSRM=0 node server.js` then `node loadtest/load.js 2000 5`.

## 2. Automated tests (20, all passing)

`npm test` runs: JS-vs-sklearn parity (3), severity/ML-verification/fusion/ranking/geohash/anti-spoofing/rate-limit/analytics unit tests (10), and an end-to-end test (7) that boots the real server and drives it with socket clients: crash -> severity -> trust -> ranked hospitals -> fan-out to nearby (and not far) phones -> patient privacy -> fusion with a second phone and a CCTV event -> dispatch -> live ambulance -> on scene -> resolve -> report -> analytics -> spoofed alert flagged -> login throttling.

## 3. Crash detection accuracy (NOT measured here)

The classifier must be evaluated on your data with `ml/train_hgb_v2.py`, which writes `ml/out/metrics.json` (precision, recall, F1, ROC-AUC, PR-AUC, false-positive rows per hour) from a block-grouped hold-out. Report those, plus:

* the in-app **false-alarm rate**: `Detections cancelled by driver / (cancelled + declared)` is computed live on the Admin > Analytics page from real countdown cancellations;
* an on-road or shake-table test for recall, with phone mounted in at least two orientations. Phone-in-cabin peak g and delta-V are weaker than vehicle-mounted crash recorders, so expect the severity estimate to be coarse.

Severity thresholds (`severity.js`) are transparent heuristics, not clinically validated. Say so in the report.

## 4. Response metrics

Admin > Analytics shows detection-to-dispatch, dispatch-to-scene and handover times (median, P90). The seeded dataset is **synthetic** (70 records, flagged `synthetic: true`) so the page is populated for the demo; cite only the live records you generate during evaluation.
