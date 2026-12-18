"""
Posmoz - BIWI head pose extraction.
Runs the same MediaPipe models Posmoz uses (FaceLandmarker with head matrix,
PoseLandmarker full) on every BIWI RGB frame and saves a small results file:
biwi_results.csv.gz (a few MB), plus biwi_calibration.json.

Usage (Windows PowerShell):
  python biwi_extract.py "C:\\path\\to\\extracted\\biwi folder"
"""
import sys, os, re, json, gzip, csv, time, urllib.request
import numpy as np, cv2, mediapipe as mp
from mediapipe.tasks.python import vision, BaseOptions

MODELS = {
    "face_landmarker.task": "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
    "pose_landmarker_full.task": "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
}
here = os.path.dirname(os.path.abspath(__file__))
for name, url in MODELS.items():
    p = os.path.join(here, name)
    if not os.path.exists(p):
        print("downloading", name); urllib.request.urlretrieve(url, p)

root = sys.argv[1] if len(sys.argv) > 1 else "."
face = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
    base_options=BaseOptions(model_asset_path=os.path.join(here, "face_landmarker.task")),
    running_mode=vision.RunningMode.IMAGE, num_faces=1, output_facial_transformation_matrixes=True))
pose = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
    base_options=BaseOptions(model_asset_path=os.path.join(here, "pose_landmarker_full.task")),
    running_mode=vision.RunningMode.IMAGE, num_poses=1))

frames, cal = [], {}
for d, _, files in os.walk(root):
    for f in files:
        m = re.match(r"(frame_\d+)_rgb\.(png|jpg|jpeg)$", f, re.I)
        if m and os.path.exists(os.path.join(d, m.group(1) + "_pose.txt")):
            frames.append((d, f, m.group(1)))
        if f.lower() == "rgb.cal":
            cal[os.path.relpath(d, root)] = open(os.path.join(d, f)).read()
frames.sort()
print(len(frames), "frames found")
if not frames:
    print("No frame_XXXXX_rgb.png with frame_XXXXX_pose.txt found. Send Claude the folder names inside the archive.")
    sys.exit(1)

FACE_KEEP = [1, 4, 10, 33, 61, 152, 199, 234, 263, 291, 454]   # nose tip, forehead, eyes, mouth, chin, cheeks
hdr = ["seq", "frame", "w", "h"] + [f"gt{i}" for i in range(12)] + ["face"] + [f"fm{i}" for i in range(16)] \
    + [f"f{k}_{c}" for k in FACE_KEEP for c in "xyz"] + ["pose"] + [f"p{k}_{c}" for k in range(13) for c in "xyzv"]
out = gzip.open(os.path.join(os.getcwd(), "biwi_results.csv.gz"), "wt", newline="")
w = csv.writer(out); w.writerow(hdr)
t0 = time.time()
for i, (d, f, stem) in enumerate(frames):
    img = cv2.imread(os.path.join(d, f))
    if img is None: continue
    h, wd = img.shape[:2]
    gt = np.loadtxt(os.path.join(d, stem + "_pose.txt")).ravel()[:12]   # 3x3 rotation then centre (mm)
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
    w.writerow(row)
    if i % 200 == 0:
        el = time.time() - t0
        print(f"{i}/{len(frames)}  about {el / (i + 1) * (len(frames) - i) / 60:.0f} min left", flush=True)
out.close()
json.dump(cal, open(os.path.join(os.getcwd(), "biwi_calibration.json"), "w"), indent=1)
face.close(); pose.close()
print("Done. Upload biwi_results.csv.gz and biwi_calibration.json to Google Drive.")
