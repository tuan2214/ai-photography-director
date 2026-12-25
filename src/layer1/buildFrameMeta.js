/**
 * Layer 1 — Package CameraController and ImuTracker snapshots into
 * Schema 14.2 CameraFrameMeta with zero undefined leaks.
 */
import { CAMERA_ANGLE_GROUPS } from '../contracts/schemas.js';

/**
 * @param {unknown} value
 * @param {number} fallback
 * @returns {number}
 */
function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Build a Schema 14.2 CameraFrameMeta object.
 * @param {Object} params
 * @param {number} [params.timestampMs]
 * @param {Record<string, any>} [params.cameraState]
 * @param {Record<string, any>} [params.imuState]
 * @returns {import('../contracts/schemas.js').CameraFrameMeta}
 */
export function buildCameraFrameMeta({
  timestampMs = Date.now(),
  cameraState = {},
  imuState = {},
} = {}) {
  const rawTimestamp = finiteOr(timestampMs, Date.now());
  const cameraFacing = cameraState.cameraFacing === 'front' ? 'front' : 'rear';
  const cameraResetSeq =
    Number.isInteger(cameraState.cameraResetSeq) && cameraState.cameraResetSeq >= 0
      ? cameraState.cameraResetSeq
      : 0;
  const aspectRatio =
    typeof cameraState.aspectRatio === 'string' && cameraState.aspectRatio.trim().length > 0
      ? cameraState.aspectRatio
      : '4:3';
  const rawZoom = finiteOr(cameraState.zoomFactor, 1);
  const zoomFactor = rawZoom > 0 ? rawZoom : 1;

  const analysisW = finiteOr(cameraState.analysisSize?.width, 1);
  const analysisH = finiteOr(cameraState.analysisSize?.height, 1);
  const captureW = finiteOr(cameraState.captureMaxSize?.width, 0);
  const captureH = finiteOr(cameraState.captureMaxSize?.height, 0);

  const orientation = imuState.orientation === 'landscape' ? 'landscape' : 'portrait';
  const rollDeg = finiteOr(imuState.smoothRollDeg, finiteOr(imuState.rollDeg, 0));
  const pitchDeg = finiteOr(imuState.pitchDeg, 0);
  const cameraAngleGroup = CAMERA_ANGLE_GROUPS.includes(imuState.cameraAngleGroup)
    ? imuState.cameraAngleGroup
    : 'eye';
  const rawShake = finiteOr(imuState.shakeScore, 0);
  const shakeScore = rawShake >= 0 ? rawShake : 0;

  return {
    timestampMs: rawTimestamp >= 0 ? rawTimestamp : 0,
    cameraFacing,
    isMirrored: Boolean(cameraState.isMirrored),
    cameraResetSeq,
    aspectRatio,
    zoomFactor,
    analysisSize: {
      width: Math.max(1, Math.round(analysisW > 0 ? analysisW : 1)),
      height: Math.max(1, Math.round(analysisH > 0 ? analysisH : 1)),
    },
    captureMaxSize: {
      width: Math.max(0, Math.round(captureW >= 0 ? captureW : 0)),
      height: Math.max(0, Math.round(captureH >= 0 ? captureH : 0)),
    },
    imu: {
      orientation,
      rollDeg,
      pitchDeg,
      cameraAngleGroup,
      shakeScore,
    },
    deviceId: typeof cameraState.deviceId === 'string' ? cameraState.deviceId : null,
    deviceLabel: typeof cameraState.deviceLabel === 'string' ? cameraState.deviceLabel : null,
  };
}
