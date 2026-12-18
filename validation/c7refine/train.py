import numpy as np, pickle, sys, json
sys.path.insert(0, '.'); import refine as R
from sklearn.linear_model import Ridge
D = pickle.load(open('data.pkl', 'rb')); n = len(D)
def cva(tr, c7): d = np.asarray(tr) - np.asarray(c7); return np.degrees(np.arctan2(-d[1], abs(d[0])))
def stats(name, pred, ref):
    d = pred - ref; sd = d.std(ddof=1); Y = np.c_[ref, pred]; k = 2; gm = Y.mean(); m = len(ref)
    msr = k * ((Y.mean(1) - gm) ** 2).sum() / (m - 1); msc = m * ((Y.mean(0) - gm) ** 2).sum()
    mse = ((Y - Y.mean(1, keepdims=True) - Y.mean(0, keepdims=True) + gm) ** 2).sum() / (m - 1)
    icc = (msr - mse) / (msr + mse + 2 * (msc - mse) / m)
    s = dict(mae=abs(d).mean(), bias=d.mean(), loa=1.96 * sd, icc=icc, within5=int((abs(d) <= 5).sum()), n=m)
    print(f"{name:30s} MAE {s['mae']:.2f} bias {s['bias']:+.2f} LoA ±{s['loa']:.1f} ICC {s['icc']:.2f} ≤5° {s['within5']}/{m}", flush=True)
    return s
ref = np.array([d['cva_ref'] for d in D])
G = np.array([d['geo'] for d in D])
YA = np.array([R.to_canon(d['F'], d['c7']) - R.to_canon(d['F'], d['ac7']) for d in D])
true = {'c7': np.array([R.to_work(d['F'], d['c7']) for d in D]), 'tr': np.array([R.to_work(d['F'], d['tr']) for d in D])}
SDS = [20, 10, 5]; NP = 25
rng = np.random.default_rng(0)
TRAIN = {}
for key in ('c7', 'tr'):
    st = []
    for sd in SDS:
        X = []; Y = []; own = []
        for i, d in enumerate(D):
            for _ in range(NP):
                p = true[key][i] + rng.normal(0, sd, 2)
                X.append(R.patch_feats(d['W0'], d['W1'], p)); Y.append(true[key][i] - p); own.append(i)
        st.append((np.array(X, np.float32), np.array(Y), np.array(own)))
    TRAIN[key] = st; print('feats', key, flush=True)
def fitA(idx, alpha):
    mu = G[idx].mean(0); sdv = G[idx].std(0) + 1e-9
    m = Ridge(alpha).fit((G[idx] - mu) / sdv, YA[idx])
    W = m.coef_.T / sdv[:, None]; b = m.intercept_ - mu @ W
    return W, b
def fitS(key, idx, alpha):
    out = []
    keep = np.isin(np.arange(n), idx)
    for X, Y, own in TRAIN[key]:
        m = keep[own]; mu = X[m].mean(0)
        r = Ridge(alpha).fit(X[m] - mu, Y[m]); W = r.coef_.T; b = r.intercept_ - mu @ W
        out.append((W.astype(np.float64), b))
    return out
def run(d, A, SC, ST):
    F = d['F']
    c7 = R.to_work(F, R.from_canon(F, R.to_canon(F, d['ac7']) + d['geo'] @ A[0] + A[1]))
    tr = R.to_work(F, d['atr'])
    for W, b in SC: c7 = c7 + R.patch_feats(d['W0'], d['W1'], c7) @ W + b
    for W, b in ST: tr = tr + R.patch_feats(d['W0'], d['W1'], tr) @ W + b
    return R.from_work(F, tr), R.from_work(F, c7)
if __name__ == '__main__':
    folds = np.arange(n) % 10; rng.shuffle(folds)
    stats('current auto', np.array([d['cva_auto'] for d in D]), ref)
    results = {}
    for aA in [1, 10]:
      for aS in [300, 1000, 3000]:
        P = np.zeros((n, 4))
        for f in range(10):
            tr_idx = np.where(folds != f)[0]
            A = fitA(tr_idx, aA); SC = fitS('c7', tr_idx, aS); ST = fitS('tr', tr_idx, aS)
            for i in np.where(folds == f)[0]:
                t, c = run(D[i], A, SC, ST); P[i] = np.r_[t, c]
        pred = np.array([cva(p[:2], p[2:]) for p in P])
        predp = np.array([cva(D[i]['tr'], p[2:]) for i, p in enumerate(P)])
        results[(aA, aS)] = stats(f'A{aA} S{aS} 10-fold', pred, ref)
        stats(f'  (physio tragus)', predp, ref)
        np.save(f'cv_A{aA}_S{aS}.npy', P)
    json.dump({f'{k[0]}_{k[1]}': v for k, v in results.items()}, open('cv.json', 'w'), indent=1)
