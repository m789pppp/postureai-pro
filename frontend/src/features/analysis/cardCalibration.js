/**
 * cardCalibration.js — camera calibration from the printed Posmoz card (pure, unit-tested).
 *
 * The card carries one AprilTag (36h11). Its printed size does NOT matter: every
 * quantity computed here is scale-free, so a printer that shrinks the page changes
 * nothing and the user never measures anything.
 *
 *   focal length   Zhang's planar method with square pixels, zero skew and the
 *                  principal point at the image centre. Each tilted view of the tag
 *                  gives two linear constraints on w = 1/f²; 4–6 views at different
 *                  angles pin f down. A frontal view carries no information and is
 *                  weighted out automatically.
 *   camera tilt    With f known, the homography of the tag lying flat on the desk
 *                  gives the plane normal = world "up" in camera coordinates
 *                  (camera frame: x right, y down, z forward — see measurementContract.js).
 *
 * Metric size (cm) comes later from the iris (11.7 mm) together with this focal length.
 */

const DEG = 180 / Math.PI;
const UNIT_SQUARE = [[0, 0], [1, 0], [1, 1], [0, 1]];

// ── small linear algebra ─────────────────────────────────────────────────────
function solveLinear(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = M[r][c] / M[c][c];
      for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = v => Math.hypot(...v);
const scale = (v, s) => v.map(x => x * s);

/**
 * Homography mapping the unit square (tag corners in order) to image points.
 * @param {Array<{x,y}>} corners  four image points, in the detector's cyclic order
 * @returns {number[][]|null} 3×3, H[2][2] = 1
 */
export function homographyFromSquare(corners, src = UNIT_SQUARE) {
  if (!corners || corners.length !== 4) return null;
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [X, Y] = src[i], { x, y } = corners[i];
    A.push([X, Y, 1, 0, 0, 0, -x * X, -x * Y]); b.push(x);
    A.push([0, 0, 0, X, Y, 1, -y * X, -y * Y]); b.push(y);
  }
  const h = solveLinear(A, b);
  if (!h) return null;
  return [[h[0], h[1], h[2]], [h[3], h[4], h[5]], [h[6], h[7], 1]];
}

/** Corners shifted so the principal point (image centre) is the origin. */
export function centerCorners(corners, W, H) {
  return corners.map(p => ({ x: p.x - W / 2, y: p.y - H / 2 }));
}

/** The two Zhang constraints of one view as rows A·w + B = 0 (w = 1/f²). */
function viewConstraints(Hm) {
  const c1 = [Hm[0][0], Hm[1][0], Hm[2][0]], c2 = [Hm[0][1], Hm[1][1], Hm[2][1]];
  const s = 1 / Math.max(norm(c1), norm(c2), 1e-12);
  const [a1, b1, d1] = scale(c1, s), [a2, b2, d2] = scale(c2, s);
  return [
    { A: a1 * a2 + b1 * b2, B: d1 * d2 },
    { A: a1 * a1 + b1 * b1 - a2 * a2 - b2 * b2, B: d1 * d1 - d2 * d2 },
  ];
}

function fitW(rows) {
  let num = 0, den = 0;
  for (const { A, B } of rows) { num += A * B; den += A * A; }
  return den > 0 ? -num / den : NaN;
}

/**
 * Focal length (px) from several views of the tag.
 * @param {Array<Array<{x,y}>>} views  corner sets, already centred (centerCorners)
 * @returns {{ focalPx:number, used:number, rejected:number } | null}
 */
export function focalFromViews(views) {
  const Hs = views.map(v => homographyFromSquare(v)).filter(Boolean);
  if (Hs.length < 3) return null;
  const per = Hs.map(Hm => viewConstraints(Hm));
  // Joint least squares over every view, then drop views whose constraints disagree
  // with the joint fit (a blurred or half-occluded frame) and refit. Single views are
  // never solved on their own: with a small, mildly tilted card one view's estimate
  // can be negative or wild while the joint fit is still well determined.
  let use = per.map((rows, i) => ({ rows, i }));
  let w = fitW(use.flatMap(p => p.rows));
  for (let iter = 0; iter < 2 && w > 0 && use.length > 3; iter++) {
    const res = use.map(p => Math.hypot(...p.rows.map(r => r.A * w + r.B)));
    const med = [...res].sort((a, b) => a - b)[res.length >> 1] || 0;
    const keep = use.filter((_, k) => res[k] <= Math.max(3 * med, 1e-12));
    if (keep.length < 3 || keep.length === use.length) break;
    use = keep; w = fitW(use.flatMap(p => p.rows));
  }
  if (!(w > 0)) return null;
  // conditioning: how much the constraints actually depend on w (frontal views ≈ 0)
  const leverage = Math.sqrt(use.flatMap(p => p.rows).reduce((s, r) => s + r.A * r.A, 0) / (use.length * 2));
  return { focalPx: 1 / Math.sqrt(w), used: use.length, rejected: per.length - use.length, leverage };
}

/**
 * Pose of the tag from its homography and the focal length.
 * @returns {{ R:number[][], t:number[], tiltDeg:number }} R columns are the tag's x, y and normal axes in camera frame
 */
export function poseFromHomography(Hm, focalPx) {
  const Ki = v => [v[0] / focalPx, v[1] / focalPx, v[2]];
  const h1 = Ki([Hm[0][0], Hm[1][0], Hm[2][0]]), h2 = Ki([Hm[0][1], Hm[1][1], Hm[2][1]]), h3 = Ki([Hm[0][2], Hm[1][2], Hm[2][2]]);
  let lam = 2 / (norm(h1) + norm(h2));
  let t = scale(h3, lam);
  if (t[2] < 0) { lam = -lam; t = scale(t, -1); }           // the tag is in front of the camera
  let r1 = scale(h1, lam), r2 = scale(h2, lam);
  // orthonormalise (symmetric Gram–Schmidt keeps both axes equally weighted)
  const u = scale(r1, 1 / norm(r1)), v = scale(r2, 1 / norm(r2));
  const a = scale([u[0] + v[0], u[1] + v[1], u[2] + v[2]], 1 / Math.hypot(u[0] + v[0], u[1] + v[1], u[2] + v[2]));
  const n0 = cross(u, v), nn = scale(n0, 1 / norm(n0));
  const bvec = cross(nn, a);
  r1 = scale([a[0] - bvec[0], a[1] - bvec[1], a[2] - bvec[2]], Math.SQRT1_2);
  r2 = scale([a[0] + bvec[0], a[1] + bvec[1], a[2] + bvec[2]], Math.SQRT1_2);
  const r3 = cross(r1, r2);
  const R = [[r1[0], r2[0], r3[0]], [r1[1], r2[1], r3[1]], [r1[2], r2[2], r3[2]]];
  const tiltDeg = Math.acos(Math.min(1, Math.abs(r3[2]))) * DEG;   // 0 = tag facing the camera
  return { R, t, tiltDeg };
}

/** Mean reprojection error (px) of the four tag corners for a pose — the calibration quality check. */
export function reprojectionErrorPx(corners, Hm, focalPx) {
  const { R, t } = poseFromHomography(Hm, focalPx);
  let e = 0;
  UNIT_SQUARE.forEach(([X, Y], i) => {
    const P = [R[0][0] * X + R[0][1] * Y + t[0], R[1][0] * X + R[1][1] * Y + t[1], R[2][0] * X + R[2][1] * Y + t[2]];
    const x = focalPx * P[0] / P[2], y = focalPx * P[1] / P[2];
    e += Math.hypot(x - corners[i].x, y - corners[i].y);
  });
  return e / 4;
}

/**
 * Camera pitch and roll from the tag lying flat on the desk (its normal is world up).
 * Contract signs: camera_pitch_deg + = camera looking down.
 */
export function cameraTiltFromFlatTag(Hm, focalPx) {
  const { R } = poseFromHomography(Hm, focalPx);
  let up = [R[0][2], R[1][2], R[2][2]];
  if (up[1] > 0) up = scale(up, -1);                          // y points down in the camera frame
  return {
    pitchDeg: Math.atan2(-up[2], -up[1]) * DEG,
    rollDeg: Math.atan2(up[0], -up[1]) * DEG,
  };
}

/** How different two views are (deg between tag normals) — used to collect varied views. */
export function viewSpreadDeg(Ha, Hb, focalPx) {
  const na = poseFromHomography(Ha, focalPx).R.map(r => r[2]);
  const nb = poseFromHomography(Hb, focalPx).R.map(r => r[2]);
  const d = Math.abs(na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2]);
  return Math.acos(Math.min(1, d)) * DEG;
}

/** Default focal guess (65° horizontal FOV), only to rank views before f is known. */
export const focalGuess = W => (W / 2) / Math.tan((65 / 2) / DEG);
