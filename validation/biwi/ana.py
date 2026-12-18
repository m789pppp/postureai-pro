import pandas as pd, numpy as np, json
d = pd.read_csv('results.csv.gz'); cal = json.load(open('cal.json'))
def rext(seq):
    L = [l.split() for l in cal[seq].strip().split('\n')]
    L = [l for l in L if l]
    return np.array(L[4:7], float)   # rows: 3 intrinsic, 1 distortion, 3 rotation
def euler(R):
    sy = np.hypot(R[0,0], R[1,0])
    return np.degrees([np.arctan2(R[2,1], R[2,2]), np.arctan2(-R[2,0], sy), np.arctan2(R[1,0], R[0,0])])
G = d[[f'gt{i}' for i in range(9)]].values.reshape(-1,3,3)
out = {k: [] for k in ['A','AT','B','BT']}
for g, s in zip(G, d.seq):
    E = rext(s)
    for k, R in [('A', g), ('AT', g.T), ('B', E @ g), ('BT', (E @ g).T)]:
        out[k].append(euler(R))
for k in out: d[[f'{k}_p', f'{k}_y', f'{k}_r']] = np.array(out[k])
f = d[d.face == 1].copy()
M = f[[f'fm{i}' for i in range(16)]].values.reshape(-1,4,4)
mp_e = np.array([euler(m[:3,:3]) for m in M])
f['mp_p'], f['mp_y'], f['mp_r'] = mp_e.T
for k in out:
    for a in 'pyr':
        c = np.corrcoef(f['mp_p'], f[f'{k}_{a}'])[0,1]
        if abs(c) > 0.5: print('mp pitch vs', k, a, round(c,3))
f.to_pickle('f.pkl'); d.to_pickle('d.pkl')
print(len(d), len(f))
