# Side check C7 / tragus refiner

Moves Side check's starting points for **sitting** photos closer to where a physiotherapist marks C7 and the tragus. The browser code is `frontend/src/features/analysis/c7Refine.js`; the weights are `frontend/public/models/sidecheck-c7-v1.json`.

## Data
MMD-MSD (Markova, Ganchev, Filkova, Markov. Algorithms 2024;17(5):187, doi 10.3390/a17050187): photo 5 (seated at a computer, profile), raw photos matched to the photos with markers placed by two physiotherapists. 92 people with all markers and a reference CVA of 15–75°. The dataset's licence is not stated by the authors (the article is CC BY); permission for product use is being asked for.

The photos are not in this repository.

## Method
1. MediaPipe pose → Side check's plain guess (`initialPoints`).
2. Ridge correction of C7 from 9 landmarks and the plain guess (ear–shoulder units).
3. Three cascaded-regression steps (Supervised Descent Method, Xiong & De la Torre, CVPR 2013) on HOG patches at two scales, separately for C7 and the tragus. Ridge alpha 1 (step 2) and 300 (step 3).

## Results (10-fold cross-validation, each person in one fold; CVA vs the physiotherapists' markers)
| | MAE | Bias | 95% LoA | ICC(2,1) | Within 5° |
|---|---|---|---|---|---|
| Plain guess (sidecheck-1.0) | 4.74° | −2.23° | ±11.5° | 0.66 | 58/92 |
| Refined (sidecheck-1.1) | 2.68° | −1.61° | ±7.2° | 0.88 | 80/92 |

Alpha was picked on one fold split and reported on a second split. Clinician photo CVA inter-rater ICC for comparison: 0.88 (Cote et al. 2021, doi 10.5195/ijt.2021.6346).

`parity_real.py` checks the browser code against `refine.py` on all 92 photos: largest difference 0.011 px.

## Limits
One lab, one camera, one chair, a grid background, many people wearing masks, all facing left (the code mirrors right-facing photos). Not yet tested on phone photos at home. Standing photos keep the plain guess. The assessor still checks and moves both points; the angle after that check is the measurement of record.

## Held-out check: corrected sitting (photo 6), 2026-12-20
The refiner was trained on photo 5 only. Photo 6 is the same people after a physiotherapist corrected their sitting posture, so the neck and head sit differently and none of these photos was used in training. 27 people, each with markers placed by the same two physiotherapists.

The photos with markers were used after removing the drawn dots (`heldout/inpaint.py`, OpenCV inpainting), so the model cannot see them. On one person checked both ways, the dot-free marked photo and the raw photo gave 40.6° and 40.2°.

| Photo 6, CVA vs the physiotherapists' markers | MAE | Bias | 95% LoA | ICC(2,1) [bootstrap 95% CI] | Within 5° |
|---|---|---|---|---|---|
| Plain guess | 7.84° | −6.81° | ±15.9° | 0.37 [0.12–0.60] | 12/27 |
| Shipped Side check (refined), before the assessor moves anything | 4.55° | −3.81° | ±13.4° | 0.60 [0.20–0.92] | 19/27 |
| Our C7 with the physiotherapist's tragus | 2.09° | −1.02° | ±4.9° | 0.96 [0.91–0.98] | 25/27 |
| The physiotherapist's C7 with our tragus | 3.51° | −2.90° | ±11.8° | 0.68 [0.31–0.94] | 22/27 |

What this shows:
1. The C7 detector carries over to a posture it never saw (median C7 error 5% of the ear-to-C7 length).
2. Almost all of the error is the tragus point. In 4 of 27 people (15%) hair, glasses or an earring covered the ear and MediaPipe put the ear landmark on the temple or the glasses arm, 25–58% of the ear-to-C7 length forward of the tragus; CVA was then 7–29° too small. MediaPipe's ear visibility was 0.99 or more in those photos, so it cannot flag them. The Side check screen now tells the assessor to check the tragus point first.
3. Change within a person: for 26 people with both photos (photo 5 scored by the 10-fold models, so nobody is scored by a model that saw them), the measured change correlated with the real change at r = 0.73 (0.90 when the ear was visible), mean error of the change 3.4°. All 19 people whose real CVA changed by 5° or more were measured as changing in the right direction.

`heldout/evalm.py` scores one photo; `heldout/statsm.py` and `heldout/change.py` make the numbers above. Same limits as above: one lab, one camera, one chair.
