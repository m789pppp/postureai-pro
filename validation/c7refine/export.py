import numpy as np, sys, json, base64
sys.argv=['x']; exec(open('train.py').read().split("if __name__")[0])
allidx = np.arange(n)
A = fitA(allidx, 1); SC = fitS('c7', allidx, 300); ST = fitS('tr', allidx, 300)
b64 = lambda a: base64.b64encode(np.ascontiguousarray(a, dtype='<f4').ravel().tobytes()).decode()
st = lambda W, b: {"W": b64(W), "b": [float(b[0]), float(b[1])]}
model = {"version": "c7refine-1",
  "about": "Side check C7/tragus refiner. Trained on MMD-MSD photo 5 (seated profile), 92 people, markers by 2 physiotherapists (Markova et al. 2024, doi 10.3390/a17050187). Research data, licence not stated by the authors.",
  "cv": {"folds": 10, "n": 92, "mae": 2.68, "bias": -1.61, "loa95": 7.2, "icc21": 0.88, "within5": 80},
  "A": st(A[0], A[1]), "c7": [st(W, b) for W, b in SC], "tr": [st(W, b) for W, b in ST]}
json.dump(model, open('sidecheck-c7-v1.json', 'w'), separators=(',', ':'))
# weights as float32, the way the browser will see them
f32 = lambda a: np.frombuffer(base64.b64decode(b64(a)), '<f4').astype(np.float64).reshape(np.shape(a))
A32 = (f32(A[0]), np.array(A[1])); SC32 = [(f32(W), np.array([float(b[0]), float(b[1])])) for W, b in SC]; ST32 = [(f32(W), np.array([float(b[0]), float(b[1])])) for W, b in ST]
# parity fixture on a synthetic image (no dataset pixels)
Wd, Hd = 600, 800
yy, xx = np.mgrid[0:Hd, 0:Wd].astype(float)
gray = (128 + 60*np.sin(xx/17) + 40*np.cos(yy/23) + 20*np.sin((xx+yy)/7)).astype(np.float32)
d0 = D[3]; s = 600 / d0['W0'].shape[0]
# landmarks: take a real pose shape, rescale into the synthetic frame (normalised coords)
L = d0['L'].copy(); sh = L[11, :2]; L[:, :2] = (L[:, :2] - sh) * 0.25 + np.array([330, 420])
ac7 = (d0['ac7'] - sh) * 0.25 + np.array([330, 420]); atr = (d0['atr'] - sh) * 0.25 + np.array([330, 420])
out = {}
for facing in (-1, 1):
    LL = L.copy(); c7a = ac7.copy(); tra = atr.copy()
    if facing == 1:
        LL[:, 0] = Wd - LL[:, 0]; c7a[0] = Wd - c7a[0]; tra[0] = Wd - tra[0]
    F = R.frame(LL, facing)
    geo = R.geo_feats(F, LL, c7a, tra)
    dd = dict(F=F, geo=geo, ac7=c7a, atr=tra)
    W0 = R.work_image(F, gray.astype(np.float64)); dd['W0'] = W0; dd['W1'] = R.half(W0)
    t, c = run(dd, A32, SC32, ST32)
    out[str(facing)] = {"lms": [{"x": float(p[0]) / Wd, "y": float(p[1]) / Hd, "visibility": float(p[2])} for p in LL],
                        "auto": {"tragus": {"x": float(tra[0]), "y": float(tra[1])}, "c7": {"x": float(c7a[0]), "y": float(c7a[1])}, "facing": facing},
                        "expect": {"tragus": {"x": float(t[0]), "y": float(t[1])}, "c7": {"x": float(c[0]), "y": float(c[1])}}}
json.dump({"W": Wd, "H": Hd, "cases": out}, open('c7Refine.fixture.json', 'w'), indent=1)
print(json.dumps({k: v['expect'] for k, v in out.items()}))
import os; print(os.path.getsize('sidecheck-c7-v1.json'))
