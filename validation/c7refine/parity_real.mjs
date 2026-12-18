import fs from "fs";
import { decodeModel, refineRaw, refinePoints } from "/home/claude/postureai-pro/frontend/src/features/analysis/c7Refine.js";
const model = decodeModel(JSON.parse(fs.readFileSync("/home/claude/postureai-pro/frontend/public/models/sidecheck-c7-v1.json")));
const c = JSON.parse(fs.readFileSync("/tmp/case.json"));
const b = fs.readFileSync("/tmp/g.f32");
const gray = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
const r = refineRaw(gray, c.W, c.H, c.lms, c.auto, model);
const p = refinePoints(gray, c.W, c.H, c.lms, c.auto, model);
console.log(JSON.stringify({ ...r, ok: !!p }));
