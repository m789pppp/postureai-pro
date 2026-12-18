import numpy as np, sys, json, base64, cv2, os, subprocess
sys.argv=['x']; exec(open('train.py').read().split("SDS = ")[0])
m = json.load(open('sidecheck-c7-v1.json'))
f = lambda s: np.frombuffer(base64.b64decode(s['W']), '<f4').astype(float).reshape(-1, 2)
A = (f(m['A']), np.array(m['A']['b'])); SC = [(f(s), np.array(s['b'])) for s in m['c7']]; ST = [(f(s), np.array(s['b'])) for s in m['tr']]
def run(d):
    F = d['F']
    c7 = R.to_work(F, R.from_canon(F, R.to_canon(F, d['ac7']) + d['geo'] @ A[0] + A[1])); tr = R.to_work(F, d['atr'])
    for W, b in SC: c7 = c7 + R.patch_feats(d['W0'], d['W1'], c7) @ W + b
    for W, b in ST: tr = tr + R.patch_feats(d['W0'], d['W1'], tr) @ W + b
    return R.from_work(F, tr), R.from_work(F, c7)
rows = []; jsc = []
for d in D[:int(sys.argv[1]) if len(sys.argv) > 1 else 92]:
    rec = json.load(open(f"../rec/{d['file']}.json"))
    g = cv2.imread('/home/claude/data/mmdmsd/raw/' + d['file'])
    gray = (cv2.cvtColor(g, cv2.COLOR_BGR2RGB).astype(float) @ np.array([0.299, 0.587, 0.114])).astype('<f4')
    H, W = gray.shape; gray.tofile('/tmp/g.f32')
    t, c = run(d)  # reference uses float64 gray from prep; JS gets float32
    L = d['L']
    case = {"W": W, "H": H, "lms": [{"x": p[0] / W, "y": p[1] / H, "visibility": p[2]} for p in L],
            "auto": {"tragus": {"x": d['atr'][0], "y": d['atr'][1]}, "c7": {"x": d['ac7'][0], "y": d['ac7'][1]}, "facing": rec['auto']['facing']}}
    json.dump(case, open('/tmp/case.json', 'w'))
    o = json.loads(subprocess.check_output(['node', 'parity_real.mjs']))
    rows.append(dict(file=d['file'], py=[*t, *c], js=[o['tragus']['x'], o['tragus']['y'], o['c7']['x'], o['c7']['y']], ok=o['ok'], ref=d['cva_ref']))
    print(d['file'], np.abs(np.array(rows[-1]['py']) - rows[-1]['js']).max().round(3), o['ok'], flush=True)
json.dump(rows, open('parity_real.json', 'w'))
