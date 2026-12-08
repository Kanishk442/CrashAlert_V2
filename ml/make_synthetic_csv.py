"""SYNTHETIC stand-in with the same schema as FinalDatasetCsv.csv (Acc X/Y/Z, gyro_x/y/z, label).
Only for CI / parity tests. Never report accuracy measured on this data."""
import numpy as np, pandas as pd, sys
rng = np.random.default_rng(7)
def seg(n, crash):
    a = rng.normal(0, .35, (n, 3)) + [0, 0, 9.8]; g = rng.normal(0, 8, (n, 3))
    y = np.zeros(n, int)
    if crash:
        k = rng.integers(3, 9); s = rng.integers(0, n - 40)
        a[s:s+k] += rng.normal(0, 28, (k, 3)); g[s:s+k] += rng.normal(0, 260, (k, 3)); y[s:s+25] = 1   # label the rows whose window holds the impact
    else:
        a[:, 0] += rng.uniform(0, 3) * np.sin(np.arange(n) / rng.uniform(5, 20))
        if rng.random() < .25:
            s = rng.integers(0, n - 4); a[s:s+4, 2] += rng.uniform(6, 14)
    return a, g, y
parts = [seg(200, i % 2 == 0) for i in range(120)]
A = np.vstack([p[0] for p in parts]); G = np.vstack([p[1] for p in parts]); Y = np.concatenate([p[2] for p in parts])
pd.DataFrame({"Acc X": A[:, 0], "Acc Y": A[:, 1], "Acc Z": A[:, 2], "gyro_x": G[:, 0], "gyro_y": G[:, 1], "gyro_z": G[:, 2], "label": Y}
             ).to_csv(sys.argv[1] if len(sys.argv) > 1 else "synthetic.csv", index=False)
