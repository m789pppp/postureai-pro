# Held-out check: run the shipped Side check (auto guess + c7Refine.js) on raw photos the model never saw.
# usage: python3 eval6.py <image> <personID> <photoNo>   -> appends a line to out_<photoNo>.jsonl
import sys, json, subprocess, numpy as np, cv2, mediapipe as mp
sys.path.insert(0,'/home/claude/mlwork'); import process as P
from markers import cva
path, pid, ph = sys.argv[1], int(sys.argv[2]), sys.argv[3]
im = cv2.imread(path); h0, w0 = im.shape[:2]; k = min(1, P.MAX_SIDE/max(h0, w0))
small = cv2.resize(im, (round(w0*k), round(h0*k)), interpolation=cv2.INTER_AREA)
res = P.model().detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(small, cv2.COLOR_BGR2RGB)))
out = {"id": pid, "photo": ph}
if not res.pose_landmarks:
    out["err"] = "nopose"
else:
    L = res.pose_landmarks[0]; W, H = small.shape[1], small.shape[0]
    mask = np.squeeze(res.segmentation_masks[0].numpy_view().astype(np.float32)) if res.segmentation_masks else None
    g = P.initial_points(L, W, H, mask); s = 1/k
    atr = (g["tragus"][0]*s, g["tragus"][1]*s); ac7 = (g["c7"][0]*s, g["c7"][1]*s)
    out.update(ok_view=bool(g["ok"]), facing=g["facing"], cva_auto=cva(atr, ac7))
    gray = (cv2.cvtColor(im, cv2.COLOR_BGR2RGB).astype(float) @ np.array([0.299, 0.587, 0.114])).astype('<f4')
    gray.tofile('/tmp/g.f32')
    case = {"W": w0, "H": h0, "lms": [{"x": l.x, "y": l.y, "visibility": l.visibility} for l in L],
            "auto": {"tragus": {"x": atr[0], "y": atr[1]}, "c7": {"x": ac7[0], "y": ac7[1]}, "facing": g["facing"]}}
    json.dump(case, open('/tmp/case.json', 'w'))
    o = json.loads(subprocess.check_output(['node', '/home/claude/mlwork/v2/parity_real.mjs']))
    t = (o['tragus']['x'], o['tragus']['y']); c = (o['c7']['x'], o['c7']['y'])
    out.update(refine_ok=o['ok'], cva_new=cva(t, c) if o['ok'] else out["cva_auto"], cva_raw=cva(t, c))
open(f'/home/claude/mlwork/p6/out_{ph}.jsonl', 'a').write(json.dumps(out) + "\n")
print(json.dumps(out))
