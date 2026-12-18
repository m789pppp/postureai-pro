import json, numpy as np, cv2, sys, pickle
sys.path.insert(0, '.'); import refine as R
rows = list(np.load('../feats.npy', allow_pickle=True))
D = []
for r in rows:
    rec = json.load(open(f"../rec/{r['file']}.json"))
    L = np.array(rec['lms'], float)[:, [0, 1, 3]]
    a = rec['auto']
    g = cv2.imread('/home/claude/data/mmdmsd/raw/' + r['file'])
    gray = cv2.cvtColor(g, cv2.COLOR_BGR2RGB).astype(float) @ np.array([0.299, 0.587, 0.114])
    F = R.frame(L, a['facing'])
    W0 = R.work_image(F, gray); W1 = R.half(W0)
    ac7 = np.array(a['c7']); atr = np.array(a['tragus'])
    D.append(dict(file=r['file'], F=F, L=L, W0=W0.astype(np.float32), W1=W1.astype(np.float32),
                  geo=R.geo_feats(F, L, ac7, atr), ac7=ac7, atr=atr, c7=np.array(r['c7']), tr=np.array(r['tr']),
                  cva_ref=r['cva_ref'], cva_auto=r['cva_auto']))
    print(r['file'], end=' ', flush=True)
pickle.dump(D, open('data.pkl', 'wb')); print('\nn', len(D))
cv2.imwrite('w_example.png', D[0]['W0'].astype(np.uint8))
