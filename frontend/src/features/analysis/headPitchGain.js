/**
 * Default correction for MediaPipe's head pitch when the person has no face-card check.
 *
 * Measured on the BIWI Kinect Head Pose database (Fanelli et al., IJCV 2013,
 * doi 10.1007/s11263-012-0549-0): 24 sequences, 5,857 frames facing the camera
 * (|yaw| <= 20 deg), pitch read against each person's neutral as the app does. MediaPipe
 * read chin-down flexion at 0.806 of the true angle and chin-up extension at 0.936
 * (medians of per-frame ratios; leave-one-person-out range 0.794-0.820 for flexion).
 * Dividing by these removed the bias up to 30 deg and raised detection of flexion above
 * 25 deg (ISO 11226) from 36% to 71% of frames, specificity 100% -> 98%.
 * Scripts and table: validation/biwi/. Limits: Kinect at 1 m, head turned on a still trunk.
 */
export const BIWI_PITCH_GAIN = Object.freeze({ flexion: 0.806, extension: 0.936 });

/**
 * Head pitch relative to neutral (+ = chin down), corrected.
 * cardGain: the person's own measured gain (face card), used instead when given.
 */
export function correctPitchRel(rel, cardGain = null) {
  if (rel == null || !Number.isFinite(rel)) return rel;
  if (Number.isFinite(cardGain) && cardGain > 0) return rel / cardGain;
  return rel / (rel > 0 ? BIWI_PITCH_GAIN.flexion : BIWI_PITCH_GAIN.extension);
}
