# Checking the engine against a real person

Twenty minutes, one person, one camera. This is the check that has never been
run, and it is the only thing standing between "accurate against a model I
wrote" and "accurate".

Every figure the engine reports was measured against a synthetic subject — a
rigid-body model in `frontend/src/features/analysis/syntheticSubject.mjs` with
known joint angles. That model has been wrong five separate times, and each
time it flattered the engine: the z sign was inverted, the nose sat in the
wrong plane, distance was measured from the shoulders instead of the eyes, the
arms were posed straight instead of typing, and the noise function left the
depth channel perfectly clean. Every one was found by checking the instrument
rather than re-reading the result. So the numbers below are a prediction, not
a measurement, until a real camera has agreed with them.

## Turning the readout on

Add `?validate=1` to the live page URL, or run `localStorage.setItem("posmoz_validate","1")`
in the console. A panel appears bottom-left with every metric, its value, and
whether it is being counted. It is off by default and cannot appear in front of
a participant by accident.

**Turn it off before anyone else uses the app.**

## The runs

Sit at a normal working distance, good even lighting, face and shoulders in
frame. Let the score settle for about 30 seconds first — several metrics learn
your neutral before they report anything, and readings taken during that window
mean nothing.

| # | Hold this | Watch | Engine should say | Fails if |
|---|---|---|---|---|
| 1 | Sit normally, look straight ahead | all rows | everything near zero, most rows `ok` | anything reads a defect while you sit well |
| 2 | Turn your head ~45° to one side (roughly halfway to your shoulder) | Head yaw | 40-50° | reads under 30 or over 60 |
| 3 | Turn ~45° the other way | Head yaw | 40-50°, opposite sign | the sign does not flip |
| 4 | Push your chin forward, keeping your back still | Forward head | rises by several cm | it does not move |
| 5 | Round your shoulders forward, as if hunching over a phone | Rounded (protraction) | rises to roughly 4-8cm | stays at 0, or says `n/a` |
| 6 | Lean sideways about 15° | Lateral lean | 12-18° | reads near zero |
| 7 | Sit back to neutral | all rows | returns near zero | a value stays stuck high |

For run 2 and 3, 45° is easier to hold accurately than 30: turn until your nose
lines up roughly over your shoulder, then come back halfway.

## The one that matters most

**Run 5.** Rounded shoulders and head yaw both read MediaPipe's depth channel,
which is estimated rather than measured and varies by device. If the panel says
`n/a` for rounded shoulders on your laptop, that is the engine correctly
refusing to guess — but it also means that metric will not work for
participants on similar hardware, and you should know that before the pilot,
not during it.

Note which laptop and camera you used. If you can, repeat on a second device.

## Recording it

Press **copy** in the panel while holding each pose and paste the block into a
note with the pose name. Seven blocks is the whole dataset.

Send them to me and I will tell you honestly whether the engine's numbers
survive contact with a real camera, and which of them need adjusting. If they
match, the accuracy figures in this repo stop being a claim about a model and
become a claim about the product — and that is a sentence you can put in front
of an ethics committee.

## Score v2 and the Posmoz card (December 2026)

The live score now comes from score v2 (`features/analysis/scoreV2.js`): head flexion
and forward head combined into one angle, ISO 11226 zones, and holding time. The old
weighted-average score is still available for comparison with `?score=v1`.

Before a validation run:

1. Print the Posmoz card from the calibration screen (any size) and calibrate with it:
   tilt it until the five bars fill, then lay it flat on the desk if the camera can see
   it. The calibration result then shows the distance as measured by the card.
2. Open the live page with `?validate=1`. The readout gains a SCORE V2 block: head
   flexion (and whether it is relative to gravity or to your neutral), protraction,
   eye distance, θ_eff, zone, holding time, live and session scores.
3. Run the poses in the table above. Expected for v2: sitting upright reads green;
   chin forward raises protraction and θ_eff; looking down raises head flexion;
   moving the chair closer changes eye distance and nothing else.
4. Press "download recording (numbers only)". Replay it with
   `node validation/replayScore.mjs "<file>.json"` to compare scorer changes on the
   same real session.

The numbers marked CALIBRATE in `scoreV2.js` (yellow intensity slope, holding-time
constant, recovery time, modifiers) are the ones to tune against physiotherapist
RULA/ROSA ratings of the same sessions.

## Card on the face (December 2026)

The calibration card is now held on the forehead (or the cheek, beside the eye) while the
person slowly nods and turns the head. One step gives:

- focal length (same Zhang fit; each view averages 3 steady detections, 8 views),
- the face's real distance from the card pose,
- the person's own iris diameter (`calib.iris_mm`, `iris_source: card | stored | population`),
  used by `distanceFromIris()` instead of the population 11.7 mm,
- `calib.head_check`: least-squares gain and correlation of MediaPipe's head pitch/yaw
  against the card's angle. Experiment `?exp=headcard` divides head flexion by that gain
  when r ≥ 0.9 and 0.5 ≤ |gain| ≤ 2.

Stated assumptions: the card is printed at 100 % (tag border 40 mm, card = bank-card size);
the iris plane is 10 mm behind the card (forehead 10–15 mm, cheek 0–8 mm, so ±5 mm ≈ ±1 %
at 45 cm). An iris outside 10.2–13.2 mm is refused (usually a wrong print scale).

Simulation (faceCard.test.mjs, 0.25 px corner noise, 45 cm): focal −0.8 %, iris 12.28 vs
12.3 mm, distance 45.3 vs 45 cm; a MediaPipe pitch reading 30 % low or with a flipped sign
is detected. Not yet checked on a real face. First real-person check: hold the card on the
forehead, nod ±25°, read `head_check` in the validation readout (`?validate=1`), and compare
the face distance with a tape measure.

## Front-camera pilot with the card (score v2 measurements)

What the product scores on is front-camera head flexion, forward head in cm and
eye-to-camera distance. The study panel (front camera) now records these three as
`head_flexion_deg`, `protraction_cm`, `view_distance_cm` (measure version clinical-1.3).
Their `method` carries the source and reference frame (`v2_face_matrix_gravity` when the
desk step was done, `v2_face_matrix_neutral` when it was skipped); the analyser keeps
different methods apart.

Per participant, about 15 minutes:

1. Calibrate with the card on the forehead (the desk step if the desk is in view).
   Note `iris` and `head check` from the `?validate=1` readout.
2. Open the study panel, choose **Front camera**, participant code, rater code.
3. Posture `habitual`: the participant works as they normally do for a minute, then
   holds it. Tape the outer eye corner to camera lens distance, and read the phone
   inclinometer held flat on the forehead (zeroed in a neutral, level-gaze posture).
   Capture 15 s, twice. References: tape cm for `view_distance_cm`, inclinometer degrees
   for `head_flexion_deg`. This is the primary posture in criteria.json: the reference
   varies between people, which is what ICC needs.
4. Optional bias checks: postures `flex15` and `flex30` (look down until the phone reads
   about 15° and 30°) and `dist45` / `dist75`. A fixed reference within a posture gives
   bias and limits of agreement, not ICC.
5. Export CSV, fill `reference_value`, run
   `node validation/analyze.mjs file.csv --out results`.

10–15 participants is a pilot: it shows bias and gross errors and sizes the real
study. Validity verdicts need the `min_participants` in criteria.json (33) and
`loa_max` limits set by the PI before the first participant.

## Side check: CVA from a side photo (December 2026)

The front camera cannot measure the craniovertebral angle: forward head position lies
along the depth axis, which the pose model only estimates. Physiotherapists measure CVA
from a side photo with a point on the tragus and a point on the C7 spinous process, read
in Kinovea or ImageJ. Published reliability of that method on the same photo is high
(ICC 0.95 to 0.98, SEM about 1°, MDC95 2.4° to 2.8°), and a 2025 meta-analysis of 29
studies gives a pooled test-retest ICC of 0.90 for photographic CVA. Those are figures for
the method, not for Posmoz.

`/sidecheck.html` reproduces that method. The pose model places a starting point on the
ear and a guess at C7 (behind and above the shoulder, moved to the back of the neck with
the person mask). The assessor checks both points and drags them, with a magnifier and
one-pixel nudges. Each saved photo exports two rows, metric `cva_photo`, unit `deg`:
`method=auto` (the model's points) and `method=manual` (after the assessor). Photos stay on
the device, upright and without EXIF, and download with a name that matches the row
(`P01_standing_t1_A.jpg`), so Kinovea reads the same pixels the points refer to. `notes`
carries the photo id, phone tilt at capture (camera with level only), how many pixels
each point was moved and the image size. Measure version `sidecheck-1.0`.

### What the study answers

1. **Assessor's Side check vs Kinovea, same photo** (`manual`). Tests the tool: the angle,
   the magnifier and dragging on a phone. Expect close agreement; anything else is a bug.
2. **Model's points vs Kinovea** (`auto`). Tests whether the automatic guess could be used
   without an assessor. Report it; nothing in the product uses it unchecked.
3. **Reliability of the Side check.** Intra-rater: the same assessor re-measures every
   photo at least a week later with "Hide values" on and **Measure again** (same photo,
   fresh model points, so the first placement is not shown). Inter-rater: a second
   assessor measures the same photos. ICC(2,1), SEM and MDC95 come out per rater.
4. **Test-retest of the whole procedure.** Two photos per session with the participant
   stepping away and back in between. This includes the person's own posture variation
   and is the figure a clinic needs to tell real change from noise.

### Per participant, about 10 minutes

1. Palpate and mark C7 (the most prominent spinous process at the base of the neck;
   confirm with neck extension: C6 slides forward under the finger, C7 stays) and the tragus with small
   round stickers. Hair behind the ear, collar down.
2. Phone on a tripod at shoulder height, 2.5 m away, perpendicular to the sagittal plane.
   Open **Camera with level** and capture only when the tilt reads 1° or less.
3. Posture `standing`: the participant marches on the spot, stops, looks straight ahead,
   and the photo is taken after 5 seconds. Two photos, stepping away in between.
   `sitting` is optional and analysed separately (CVA is lower sitting than standing).
4. In the page: participant code, assessor code, drag both points onto the stickers, Save.
5. After the session: **Photo** downloads each photo for Kinovea. The Kinovea assessor,
   blind to the app value, measures CVA with the angle tool (C7, tragus, horizontal through
   C7) and types it into `reference_value` on both rows of that photo.
6. `node validation/analyze.mjs sidecheck.csv --criteria validation/criteria.sidecheck.json --out results`.

### Numbers set before the first participant

- **n = 33.** `walterN(0.75, 0.90, k=2, alpha 0.05, power 0.80)` in `stats.mjs`: 33
  participants to show ICC above 0.75 when the true value is 0.90.
- **Limits of agreement.** The PI writes `loa_max.cva_photo` in
  `criteria.sidecheck.json` before recruiting. A limit near the published MDC95 of
  Kinovea (about 3°) is the natural choice for `manual`; the same file judges `auto`.
- Report results only for the view, posture, population and version tested. A hijab that
  covers the ear changes where the tragus marker sits; record it in the participants file
  and run the analysis with `--by` to see whether it matters.

Sources: CVA photogrammetry reliability (J Phys Ther Sci 2025; ImageJ study, PMC12777732);
meta-analysis of 29 studies (Sci Rep 2025); computer-vision CVA app vs Kinovea, ICC 0.92,
MDC 5.07° (Applied Sciences 2023, 13(6):3910); CVA lower sitting than standing (Heliyon 2023).
