import pandas as pd, numpy as np
r = pd.read_pickle('r.pkl'); r = r.assign(mrel=r.B_p + r.err); d = r[r.B_y.abs() <= 20]
m_all, g_all = d.mrel.values, d.B_p.values
def fit(m, g):     # calibration direction: mp = k * gt, robust (median of ratios) on each side
    fp = g > 5; fn = g < -5
    return np.median(m[fp] / g[fp]), np.median(m[fn] / g[fn])
def ap(m, kf, ke): return np.where(m > 0, m / kf, m / ke)
pred = np.zeros(len(d)); K = []
for s in d.seq.unique():
    tr = (d.seq != s).values; k = fit(m_all[tr], g_all[tr]); K.append(k); pred[~tr] = ap(m_all[~tr], *k)
e = pred - g_all
print('k (flexion, extension) mean', np.mean(K, 0).round(3), 'range', np.min(K, 0).round(3), np.max(K, 0).round(3))
def show(name, p):
    e = p - g_all
    print(f"{name}: MAE {abs(e).mean():.2f} bias {e.mean():+.2f} LoA ±{1.96*e.std(ddof=1):.1f} within5 {np.mean(abs(e)<=5)*100:.0f}%")
    for lo, hi in [(-20,-10),(-10,0),(0,10),(10,20),(20,30),(30,60)]:
        k = (g_all >= lo) & (g_all < hi); print(f"   gt {lo:3d}..{hi:3d} n={k.sum():4d} bias {np.mean(e[k]):+.1f} MAE {np.mean(abs(e[k])):.1f} medianAE {np.median(abs(e[k])):.1f}")
    for thr in (15, 25):
        t = g_all > thr; q = p > thr
        print(f"  >{thr}°: sensitivity {np.mean(q[t])*100:.0f}% ({q[t].sum()}/{t.sum()}), specificity {np.mean(~q[~t])*100:.0f}%")
show('raw', m_all); show('LOPO corrected', pred)
print('final k', np.round(fit(m_all, g_all), 3))
