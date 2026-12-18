from google.colab import drive
drive.mount("/content/drive")
import subprocess, os
try:
    import mediapipe
except ImportError:
    subprocess.run("pip -q install mediapipe", shell=True, check=True)
if not os.path.isdir("/content/biwi"):
    subprocess.run('mkdir -p /content/biwi && tar -xf "/content/drive/MyDrive/biwi_head_pose.tgz.tar" -C /content/biwi', shell=True, check=True)
    subprocess.run('cd /content/biwi && find . -name "*.tgz" -o -name "*.tar.gz" | while read f; do tar -xzf "$f"; done', shell=True)
import re, json, csv, time, urllib.request
import numpy as np, cv2, mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions

STEP = 3   # every 3rd frame (frames are 1/30 s apart)
OUT = "/content/drive/MyDrive/biwi_out"
os.makedirs(OUT, exist_ok=True)
MODELS = {
    "face_landmarker.task": "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    "pose_landmarker_full.task": "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
}
for name, url in MODELS.items():
    if not os.path.exists("/content/" + name):
        urllib.request.urlretrieve(url, "/content/" + name)
face = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
    base_options=BaseOptions(model_asset_path="/content/face_landmarker.task"),
    running_mode=vision.RunningMode.IMAGE, num_faces=1, output_facial_transformation_matrixes=True))
pose = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
    base_options=BaseOptions(model_asset_path="/content/pose_landmarker_full.task"),
    running_mode=vision.RunningMode.IMAGE, num_poses=1))

root = "/content/biwi"
seqs, cal = {}, {}
for d, _, files in os.walk(root):
    for f in files:
        m = re.match(r"(frame_\d+)_rgb\.(png|jpg|jpeg)$", f, re.I)
        if m and os.path.exists(os.path.join(d, m.group(1) + "_pose.txt")):
            seqs.setdefault(d, []).append((f, m.group(1)))
        if f.lower() == "rgb.cal":
            cal[os.path.relpath(d, root)] = open(os.path.join(d, f)).read()
json.dump(cal, open(OUT + "/calibration.json", "w"), indent=1)
FACE_KEEP = [1, 4, 10, 33, 61, 152, 199, 234, 263, 291, 454]
hdr = ["seq", "frame", "w", "h"] + [f"gt{i}" for i in range(12)] + ["face"] + [f"fm{i}" for i in range(16)] \
    + [f"f{k}_{c}" for k in FACE_KEEP for c in "xyz"] + ["pose"] + [f"p{k}_{c}" for k in range(13) for c in "xyzv"]
todo = sorted(seqs)
total = sum(len(seqs[d][::STEP]) for d in todo)
print(len(todo), "sequences,", total, "frames to read")
done_n, t0, ran = 0, time.time(), 0
for d in todo:
    name = re.sub(r"[^A-Za-z0-9]+", "_", os.path.relpath(d, root)).strip("_") or "root"
    target = f"{OUT}/seq_{name}.csv"
    frames = sorted(seqs[d])[::STEP]
    if os.path.exists(target):
        done_n += len(frames); continue
    rows = []
    for f, stem in frames:
        img = cv2.imread(os.path.join(d, f))
        if img is None: continue
        h, wd = img.shape[:2]
        gt = np.loadtxt(os.path.join(d, stem + "_pose.txt")).ravel()[:12]
        im = mp.Image(image_format=mp.ImageFormat.SRGB, data=cv2.cvtColor(img, cv2.COLOR_BGR2RGB))
        fr = face.detect(im); pr = pose.detect(im)
        row = [os.path.relpath(d, root), stem, wd, h] + [round(float(v), 6) for v in gt]
        if fr.face_landmarks:
            row += [1] + [round(float(v), 6) for v in np.array(fr.facial_transformation_matrixes[0]).ravel()]
            row += [round(float(getattr(fr.face_landmarks[0][k], c)), 5) for k in FACE_KEEP for c in "xyz"]
        else:
            row += [0] + [""] * (16 + 3 * len(FACE_KEEP))
        if pr.pose_landmarks:
            L = pr.pose_landmarks[0]
            row += [1] + [round(float(getattr(L[k], c if c != "v" else "visibility")), 5) for k in range(13) for c in "xyzv"]
        else:
            row += [0] + [""] * 52
        rows.append(row); ran += 1
    with open(target + ".part", "w", newline="") as fh:
        w = csv.writer(fh); w.writerow(hdr); w.writerows(rows)
    os.replace(target + ".part", target)
    done_n += len(frames)
    left = (time.time() - t0) / max(1, ran) * (total - done_n) / 60
    print(f"{name}: saved. {done_n}/{total} frames, about {left:.0f} min left", flush=True)
face.close(); pose.close()
print("Done. All files are in the biwi_out folder in your Google Drive.")
