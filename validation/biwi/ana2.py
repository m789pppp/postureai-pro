import pandas as pd, numpy as np
d = pd.read_pickle('d.pkl'); f = pd.read_pickle('f.pkl')
x, y = f.B_p.values, f.mp_p.values
b = np.polyfit(x, y, 1); print('global fit mp = %.3f*gt + %.2f' % tuple(b), 'r', np.corrcoef(x,y)[0,1].round(3))
def rep(name, sub):
    e = sub.err.values; print(f"{name:34s} n={len(e):5d} MAE {np.abs(e).mean():.2f}  bias {e.mean():+.2f}  SD {e.std(ddof=1):.2f}  LoA ±{1.96*e.std(ddof=1):.1f}  within5 {np.mean(np.abs(e)<=5)*100:.0f}%")
# per-person neutral like the product: offset learned from frames looking straight-ish (|gt yaw|<10 & |gt pitch|<10), applied to mp
rows = []
for s, g in f.groupby('seq'):
    near = g[(g.B_y.abs() < 10) & (g.B_p.abs() < 10)]
    if len(near) < 5: continue
    off_mp = np.median(near.mp_p - near.B_p)
    g = g.assign(err=(g.mp_p - off_mp) - g.B_p)
    rows.append(g)
r = pd.concat(rows)
rep('all frames, per-person offset', r)
desk = r[(r.B_y.abs() <= 20)]
rep('facing screen (|yaw|<=20)', desk)
desk2 = desk[(desk.B_p >= -20) & (desk.B_p <= 40)]
rep('  and pitch -20..40', desk2)
b2 = np.polyfit(desk2.B_p, desk2.mp_p - (desk2.mp_p - desk2.B_p - desk2.err), 1)
print('desk slope (mp vs gt)', np.polyfit(desk2.B_p, desk2.B_p + desk2.err, 1).round(3))
for lo, hi in [(-60,-20),(-20,-10),(-10,0),(0,10),(10,20),(20,30),(30,60)]:
    s = desk[(desk.B_p >= lo) & (desk.B_p < hi)]
    if len(s): print(f'  gt pitch {lo:4d}..{hi:3d}: n={len(s):4d} bias {s.err.mean():+.1f} MAE {s.err.abs().mean():.1f}')
# detection by yaw
d['ay'] = d.B_y.abs()
for lo, hi in [(0,15),(15,30),(30,45),(45,60),(60,90)]:
    s = d[(d.ay >= lo) & (d.ay < hi)]; print(f'  |yaw| {lo}-{hi}: frames {len(s):5d} face found {s.face.mean()*100:.0f}%')
print('persons', r.seq.nunique(), 'sign check: mp positive when gt', 'positive' if np.polyfit(x,y,1)[0]>0 else 'negative')
r.to_pickle('r.pkl')
