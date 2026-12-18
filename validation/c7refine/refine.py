"""Side check C7/tragus refiner, reference implementation.
Every step here is mirrored line by line in frontend/src/features/analysis/c7Refine.js,
so the weights trained here run unchanged in the browser."""
import numpy as np
SW = 160.0          # neck length (ear-shoulder) in working pixels
N = 800             # working image side (5 neck lengths)
GEO = [0, 2, 5, 7, 8, 11, 12, 23, 24]
SWAP = {2: 5, 5: 2, 7: 8, 8: 7, 11: 12, 12: 11, 23: 24, 24: 23}

def frame(lms, facing):
    """lms: (33,3) x,y,visibility in image px. Returns dict for the canonical frame."""
    L = lms
    ear = L[7] if L[7, 2] >= L[8, 2] else L[8]
    sh = L[11] if L[11, 2] >= L[12, 2] else L[12]
    S = max(1.0, float(np.hypot(ear[0] - sh[0], ear[1] - sh[1])))
    f = -1.0 if facing > 0 else 1.0      # canonical = facing left (as in the training photos)
    return dict(ear=ear[:2].copy(), sh=sh[:2].copy(), S=S, f=f, k=SW / S,
                c=(ear[:2] + sh[:2]) / 2)

def to_canon(F, p):   # image px -> canonical units (shoulder origin, S scale, facing left)
    return np.array([F['f'] * (p[0] - F['sh'][0]), p[1] - F['sh'][1]]) / F['S']

def from_canon(F, q):
    return np.array([F['sh'][0] + F['f'] * q[0] * F['S'], F['sh'][1] + q[1] * F['S']])

def to_work(F, p):    # image px -> working px
    return np.array([N / 2 + F['f'] * (p[0] - F['c'][0]) * F['k'], N / 2 + (p[1] - F['c'][1]) * F['k']])

def from_work(F, w):
    return np.array([F['c'][0] + F['f'] * (w[0] - N / 2) / F['k'], F['c'][1] + (w[1] - N / 2) / F['k']])

def geo_feats(F, lms, auto_c7, auto_tr):
    out = []
    for i in GEO:
        j = SWAP.get(i, i) if F['f'] < 0 else i
        out += list(to_canon(F, lms[j, :2]))
    out += list(to_canon(F, auto_c7)) + list(to_canon(F, auto_tr))
    return np.array(out)

def bilinear(img, xs, ys):
    H, W = img.shape
    xs = np.clip(xs, 0, W - 1); ys = np.clip(ys, 0, H - 1)
    x0 = np.floor(xs).astype(int); y0 = np.floor(ys).astype(int)
    x1 = np.minimum(x0 + 1, W - 1); y1 = np.minimum(y0 + 1, H - 1)
    ax = xs - x0; ay = ys - y0
    return (img[y0, x0] * (1 - ax) * (1 - ay) + img[y0, x1] * ax * (1 - ay)
            + img[y1, x0] * (1 - ax) * ay + img[y1, x1] * ax * ay)

def work_image(F, gray):
    """gray: float image px. Area-like resample to N x N canonical working image, then equalise."""
    k = F['k']; m = int(max(1, min(6, np.ceil(1 / k))))
    u = np.arange(N) + 0.5 - N / 2
    acc = np.zeros((N, N))
    for a in range(m):
        da = ((a + 0.5) / m - 0.5) / k
        for b in range(m):
            db = ((b + 0.5) / m - 0.5) / k
            xs = F['c'][0] + F['f'] * (u / k + da)       # x of each column
            ys = F['c'][1] + (u / k + db)                # y of each row
            X, Y = np.meshgrid(xs - 0.5, ys - 0.5)       # pixel centres at .5
            acc += bilinear(gray, X, Y)
    w = acc / (m * m)
    return equalise(w)

def equalise(w):
    v = np.clip(np.round(w), 0, 255).astype(int)
    hist = np.bincount(v.ravel(), minlength=256)
    cdf = np.cumsum(hist); cmin = cdf[hist > 0][0]; tot = v.size
    lut = np.round((cdf - cmin) / max(1, tot - cmin) * 255)
    lut = np.maximum(lut, 0)
    return lut[v].astype(float)

def half(w):
    return (w[0::2, 0::2] + w[1::2, 0::2] + w[0::2, 1::2] + w[1::2, 1::2]) / 4

def crop(img, cx, cy, step):
    g = (np.arange(64) + 0.5 - 32) * step
    X, Y = np.meshgrid(cx + g - 0.5, cy + g - 0.5)
    return bilinear(img, X, Y)

def hog(c):
    """64x64 -> 7x7 blocks x 2x2 cells x 9 bins = 1764, L2-Hys."""
    gx = np.zeros_like(c); gy = np.zeros_like(c)
    gx[:, 1:-1] = c[:, 2:] - c[:, :-2]; gx[:, 0] = c[:, 1] - c[:, 0]; gx[:, -1] = c[:, -1] - c[:, -2]
    gy[1:-1, :] = c[2:, :] - c[:-2, :]; gy[0, :] = c[1, :] - c[0, :]; gy[-1, :] = c[-1, :] - c[-2, :]
    mag = np.hypot(gx, gy)
    ang = np.degrees(np.arctan2(gy, gx)) % 180.0
    pos = ang / 20.0 - 0.5
    b0 = np.floor(pos).astype(int); fr = pos - b0
    b1 = (b0 + 1) % 9; b0 = b0 % 9
    cells = np.zeros((8, 8, 9))
    cy = np.arange(64)[:, None] // 8 * np.ones((1, 64), int); cx = cy.T
    np.add.at(cells, (cy, cx, b0), mag * (1 - fr))
    np.add.at(cells, (cy, cx, b1), mag * fr)
    out = []
    for by in range(7):
        for bx in range(7):
            v = cells[by:by + 2, bx:bx + 2].ravel()
            v = v / np.sqrt((v * v).sum() + 1e-6)
            v = np.minimum(v, 0.2)
            v = v / np.sqrt((v * v).sum() + 1e-6)
            out.append(v)
    return np.concatenate(out)

def patch_feats(W0, W1, p):
    """p: working px. Two scales: 96 px (level 0, step 1.5) and 192 px (level 1, step 1.5)."""
    return np.r_[hog(crop(W0, p[0], p[1], 1.5)), hog(crop(W1, p[0] / 2, p[1] / 2, 1.5))]
