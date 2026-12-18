# Posmoz front-camera head pitch vs BIWI ground truth

Data: BIWI Kinect Head Pose (Fanelli et al., IJCV 2013, doi 10.1007/s11263-012-0549-0), 24 sequences of 20 people, 15,678 RGB frames 640x480 at about 1 m, ground-truth head rotation from a 3D head template. Licence: non-commercial research.
Method: MediaPipe FaceLandmarker (same model as the app) -> headPoseFromMatrix pitch, read against each person's neutral (frames with true pitch and yaw within 10 deg), the way the app reads head flexion. Ground truth rotated into the RGB camera frame with rgb.cal.
Face found: 76% of frames with |yaw| < 15 deg, 27% at |yaw| > 60.

Frames facing the screen (|yaw| <= 20 deg), n = 5,857 from 24 sequences:
| True pitch | Raw bias | Raw MAE | Corrected bias | Corrected MAE |
|---|---|---|---|---|
| -20..-10 | +0.8 | 2.1 | -0.2 | 2.1 |
| -10..0 | +0.1 | 1.2 | -0.3 | 1.3 |
| 0..10 | -0.8 | 1.2 | +0.2 | 1.3 |
| 10..20 | -2.8 | 3.0 | +0.2 | 2.5 |
| 20..30 | -4.4 | 4.5 | +0.1 | 2.9 |
| 30..60 | -9.6 | 9.6 | -4.0 | 4.2 |

MediaPipe reads chin-down flexion at about 0.81 of the true angle (extension 0.94). Correction: flexion / 0.806, extension / 0.936, checked leave-one-person-out (gain range across folds 0.794-0.820).
Detecting flexion above the ISO 11226 limit of 25 deg: sensitivity 36% raw -> 71% corrected, specificity 100% -> 98%. Above 15 deg: 83% -> 94%, specificity 100% -> 99%.
Limits: Kinect camera at 1 m (laptop webcams are closer), head turned on a still trunk (not a slumped neck), 640x480 images.
