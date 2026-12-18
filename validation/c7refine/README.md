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
