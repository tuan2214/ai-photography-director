/**
 * Layer 1 — Orientation, Tilt (Roll/Pitch), Angle Group & Shake Score Tracker.
 *
 * Node-safe: zero top-level DOM/window access.
 *
 * Pitch sign convention (vertical rear-facing phone camera):
 *   - `pitchDeg = 0`     : Camera axis horizontal (eye-level).
 *   - `pitchDeg > 0`     : Camera pitched DOWN toward floor/table (e.g. +45° food angle, +90° flat-lay).
 *   - `pitchDeg < 0`     : Camera pitched UP toward sky (low-angle shot).
 *
 * Roll sign convention:
 *   - `rollDeg = 0`      : Horizon level.
 *   - Matches existing portrait `event.gamma` sign so Apple-style horizon level counter-rotates cleanly.
 */

/**
 * Normalize screen rotation angle to one of 0, 90, 180, -90.
 * @param {number | undefined | null} screenAngle
 * @returns {0 | 90 | 180 | -90}
 */
function normalizeScreenAngle(screenAngle) {
  if (typeof screenAngle !== 'number' || !Number.isFinite(screenAngle)) return 0;
  const snapped = ((Math.round(screenAngle / 90) * 90) % 360 + 360) % 360;
  if (snapped === 270) return -90;
  return /** @type {0 | 90 | 180 | -90} */ (snapped);
}

/**
 * @returns {number}
 */
function readCurrentScreenAngle() {
  if (typeof window === 'undefined') return 0;
  if (typeof window.screen?.orientation?.angle === 'number') {
    return window.screen.orientation.angle;
  }
  if (typeof window.orientation === 'number') {
    return window.orientation;
  }
  return 0;
}

/**
 * Classify portrait vs landscape orientation from screen rotation angle.
 * @param {number | undefined | null} screenAngle
 * @returns {'portrait' | 'landscape'}
 */
export function computeOrientation(screenAngle) {
  const norm = normalizeScreenAngle(screenAngle);
  return norm === 90 || norm === -90 ? 'landscape' : 'portrait';
}

/**
 * Map W3C DeviceOrientationEvent (beta, gamma) to screen-orientation-adjusted
 * rollDeg and pitchDeg using exact 3D W3C gravity-vector projection:
 *   R = Rz(alpha) * Rx(beta) * Ry(gamma)
 *   u = R^T * [0, 0, 1]^T = [-cos(beta)*sin(gamma), sin(beta), cos(beta)*cos(gamma)]
 *
 * Rotating (ux, uy) by screen angle maps the gravity vector into screen coordinates
 * (srx, sry), eliminating Euler gimbal jumps and sign inversions at |beta| > 90°
 * across portrait (0°/180°) and landscape (90°/-90°).
 *
 * @param {{ beta?: number | null, gamma?: number | null }} event
 * @param {'portrait' | 'landscape'} [orientation]
 * @param {number} [screenAngle] - Optional exact screen angle (0, 90, 180, -90/270).
 * @returns {{ rollDeg: number, pitchDeg: number }}
 */
export function mapOrientationToRollPitch(event, orientation, screenAngle) {
  const beta = typeof event?.beta === 'number' && Number.isFinite(event.beta) ? event.beta : 0;
  const gamma = typeof event?.gamma === 'number' && Number.isFinite(event.gamma) ? event.gamma : 0;

  let normAngle = normalizeScreenAngle(screenAngle);
  if (screenAngle === undefined) {
    normAngle = orientation === 'landscape' ? 90 : 0;
  } else if (orientation === 'landscape' && normAngle !== 90 && normAngle !== -90) {
    normAngle = 90;
  } else if (orientation === 'portrait' && (normAngle === 90 || normAngle === -90)) {
    normAngle = 0;
  }

  const b = beta * (Math.PI / 180);
  const g = gamma * (Math.PI / 180);
  const ux = -Math.cos(b) * Math.sin(g);
  const uy = Math.sin(b);
  const uz = Math.cos(b) * Math.cos(g);

  let srx = ux;
  let sry = uy;
  if (normAngle === 90) {
    srx = -uy;
    sry = ux;
  } else if (normAngle === -90) {
    srx = uy;
    sry = -ux;
  } else if (normAngle === 180) {
    srx = -ux;
    sry = -uy;
  }

  const rawPitch = Math.asin(Math.max(-1, Math.min(1, uz))) * (180 / Math.PI);
  const rawRoll = Math.hypot(srx, sry) < 1e-6 ? 0 : Math.atan2(-srx, sry) * (180 / Math.PI);
  return {
    rollDeg: rawRoll === 0 ? 0 : rawRoll,
    pitchDeg: rawPitch === 0 ? 0 : rawPitch,
  };
}

/**
 * Classify camera angle group from pitchDeg using config.imu thresholds.
 * @param {number} pitchDeg
 * @param {{ angleLowPitchMaxDeg: number, angleHighPitchMinDeg: number }} imuConfig
 * @returns {'eye' | 'low' | 'high'}
 */
export function classifyCameraAngleGroup(pitchDeg, imuConfig) {
  if (pitchDeg <= imuConfig.angleLowPitchMaxDeg) return 'low';
  if (pitchDeg >= imuConfig.angleHighPitchMinDeg) return 'high';
  return 'eye';
}

/**
 * Compute shakeScore from a sliding window of acceleration + gyroscope samples.
 * Uses per-axis acceleration standard deviation (canceling steady gravity offset)
 * combined with mean gyroscope rotation magnitude, weighted strictly by imuConfig.
 *
 * @param {Array<{ timestampMs?: number, ax?: number, ay?: number, az?: number, gx?: number, gy?: number, gz?: number }>} samples
 * @param {{ shakeAccelWeight: number, shakeGyroWeight: number, shakeAccelScale: number, shakeGyroScale: number }} imuConfig
 * @returns {number}
 */
export function computeShakeScore(samples, imuConfig) {
  if (!Array.isArray(samples) || samples.length === 0) return 0;

  const n = samples.length;
  let sumAx = 0;
  let sumAy = 0;
  let sumAz = 0;
  let sumGyroMag = 0;

  for (let i = 0; i < n; i += 1) {
    const s = samples[i];
    const ax = Number.isFinite(s.ax) ? s.ax : 0;
    const ay = Number.isFinite(s.ay) ? s.ay : 0;
    const az = Number.isFinite(s.az) ? s.az : 0;
    const gx = Number.isFinite(s.gx) ? s.gx : 0;
    const gy = Number.isFinite(s.gy) ? s.gy : 0;
    const gz = Number.isFinite(s.gz) ? s.gz : 0;

    sumAx += ax;
    sumAy += ay;
    sumAz += az;
    sumGyroMag += Math.sqrt(gx * gx + gy * gy + gz * gz);
  }

  let accelStd = 0;
  if (n >= 2) {
    const meanAx = sumAx / n;
    const meanAy = sumAy / n;
    const meanAz = sumAz / n;
    let varSum = 0;
    for (let i = 0; i < n; i += 1) {
      const s = samples[i];
      const dx = (Number.isFinite(s.ax) ? s.ax : 0) - meanAx;
      const dy = (Number.isFinite(s.ay) ? s.ay : 0) - meanAy;
      const dz = (Number.isFinite(s.az) ? s.az : 0) - meanAz;
      varSum += dx * dx + dy * dy + dz * dz;
    }
    accelStd = Math.sqrt(varSum / n);
  }

  const meanGyro = sumGyroMag / n;
  const accelNorm = imuConfig.shakeAccelScale > 0 ? accelStd / imuConfig.shakeAccelScale : 0;
  const gyroNorm = imuConfig.shakeGyroScale > 0 ? meanGyro / imuConfig.shakeGyroScale : 0;
  const totalWeight = imuConfig.shakeAccelWeight + imuConfig.shakeGyroWeight;

  if (totalWeight <= 0) return 0;
  const score =
    (accelNorm * imuConfig.shakeAccelWeight + gyroNorm * imuConfig.shakeGyroWeight) / totalWeight;
  return Number.isFinite(score) && score >= 0 ? score : 0;
}

export class ImuTracker {
  /**
   * @param {Object} config - Full app config containing `horizon` and `imu` sections.
   */
  constructor(config) {
    if (!config || !config.horizon || !config.imu) {
      throw new TypeError('ImuTracker requires config with horizon and imu sections');
    }
    this._config = config;
    this._listening = false;
    this._hasImu = false;
    this._orientation = 'portrait';
    this._screenAngle = 0;
    this._rawRollDeg = 0;
    this._smoothRollDeg = 0;
    this._pitchDeg = 0;
    this._cameraAngleGroup = 'eye';
    this._shakeScore = 0;
    this._isLevelLocked = false;
    this._motionSamples = [];

    this._onOrientation = (event) => this.handleOrientation(event);
    this._onMotion = (event) => this.handleMotion(event);
    this._onScreenOrientationChange = () => {
      this._screenAngle = readCurrentScreenAngle();
      this._orientation = computeOrientation(this._screenAngle);
    };
  }

  /**
   * Request both DeviceOrientationEvent and DeviceMotionEvent permissions (iOS Safari).
   * @returns {Promise<{ orientation: string, motion: string, granted: boolean, message: string }>}
   */
  async requestPermission() {
    let orientation = 'unsupported';
    let motion = 'unsupported';

    if (typeof DeviceOrientationEvent !== 'undefined') {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        try {
          orientation = await DeviceOrientationEvent.requestPermission();
        } catch {
          orientation = 'error';
        }
      } else {
        orientation = 'granted';
      }
    }

    if (typeof DeviceMotionEvent !== 'undefined') {
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        try {
          motion = await DeviceMotionEvent.requestPermission();
        } catch {
          motion = 'error';
        }
      } else {
        motion = 'granted';
      }
    }

    const granted = orientation === 'granted' || motion === 'granted';
    let message;
    if (orientation === 'unsupported' && motion === 'unsupported') {
      message = 'Cảm biến nghiêng/chuyển động: thiết bị không hỗ trợ';
    } else if (orientation === 'granted' && (motion === 'granted' || motion === 'unsupported')) {
      message = 'Cảm biến nghiêng: Đã cấp quyền ✓';
    } else {
      message = `Cảm biến: nghiêng=${orientation}, chuyển động=${motion}`;
    }

    return { orientation, motion, granted, message };
  }

  start() {
    if (this._listening || typeof window === 'undefined') return;
    this._screenAngle = readCurrentScreenAngle();
    this._orientation = computeOrientation(this._screenAngle);

    if (typeof DeviceOrientationEvent !== 'undefined') {
      window.addEventListener('deviceorientation', this._onOrientation);
    }
    if (typeof DeviceMotionEvent !== 'undefined') {
      window.addEventListener('devicemotion', this._onMotion);
    }
    if (window.screen?.orientation?.addEventListener) {
      window.screen.orientation.addEventListener('change', this._onScreenOrientationChange);
    } else {
      window.addEventListener('orientationchange', this._onScreenOrientationChange);
    }
    this._listening = true;
  }

  stop() {
    if (!this._listening || typeof window === 'undefined') return;
    window.removeEventListener('deviceorientation', this._onOrientation);
    window.removeEventListener('devicemotion', this._onMotion);
    if (window.screen?.orientation?.removeEventListener) {
      window.screen.orientation.removeEventListener('change', this._onScreenOrientationChange);
    } else {
      window.removeEventListener('orientationchange', this._onScreenOrientationChange);
    }
    this._listening = false;
  }

  /**
   * Clear smoothing buffers, motion sliding window, and hysteresis lock.
   */
  reset() {
    this._hasImu = false;
    this._rawRollDeg = 0;
    this._smoothRollDeg = 0;
    this._pitchDeg = 0;
    this._cameraAngleGroup = 'eye';
    this._shakeScore = 0;
    this._isLevelLocked = false;
    this._motionSamples = [];
  }

  /**
   * Process a deviceorientation event with EMA smoothing and Apple-style hysteresis.
   * @param {{ beta?: number | null, gamma?: number | null }} event
   * @param {number} [screenAngleOverride]
   */
  handleOrientation(event, screenAngleOverride) {
    if (
      !event ||
      (typeof event.gamma !== 'number' && typeof event.beta !== 'number')
    ) {
      return;
    }

    const screenAngle =
      screenAngleOverride !== undefined ? screenAngleOverride : readCurrentScreenAngle();
    this._screenAngle = normalizeScreenAngle(screenAngle);
    this._orientation = computeOrientation(this._screenAngle);

    const { rollDeg, pitchDeg } = mapOrientationToRollPitch(
      event,
      this._orientation,
      this._screenAngle
    );
    this._rawRollDeg = rollDeg;

    const { imuSmoothing, levelEnterDeg, levelExitDeg } = this._config.horizon;
    if (!this._hasImu) {
      this._smoothRollDeg = rollDeg;
      this._pitchDeg = pitchDeg;
      this._hasImu = true;
    } else {
      this._smoothRollDeg = this._smoothRollDeg + (rollDeg - this._smoothRollDeg) * imuSmoothing;
      this._pitchDeg = this._pitchDeg + (pitchDeg - this._pitchDeg) * imuSmoothing;
    }

    this._cameraAngleGroup = classifyCameraAngleGroup(this._pitchDeg, this._config.imu);

    const absRoll = Math.abs(this._smoothRollDeg);
    if (!this._isLevelLocked && absRoll <= levelEnterDeg) {
      this._isLevelLocked = true;
    } else if (this._isLevelLocked && absRoll > levelExitDeg) {
      this._isLevelLocked = false;
    }
  }

  /**
   * Process a devicemotion event into the sliding shake window.
   * @param {{ acceleration?: { x?: number | null, y?: number | null, z?: number | null } | null, accelerationIncludingGravity?: { x?: number | null, y?: number | null, z?: number | null } | null, rotationRate?: { alpha?: number | null, beta?: number | null, gamma?: number | null } | null }} event
   * @param {number} [nowMs]
   */
  handleMotion(event, nowMs = Date.now()) {
    if (!event) return;
    const linear = event.acceleration;
    const hasLinear =
      linear &&
      (Number.isFinite(linear.x) || Number.isFinite(linear.y) || Number.isFinite(linear.z));
    const accel = hasLinear ? linear : event.accelerationIncludingGravity;
    const rot = event.rotationRate;

    this._motionSamples.push({
      timestampMs: nowMs,
      ax: Number.isFinite(accel?.x) ? accel.x : 0,
      ay: Number.isFinite(accel?.y) ? accel.y : 0,
      az: Number.isFinite(accel?.z) ? accel.z : 0,
      gx: Number.isFinite(rot?.alpha) ? rot.alpha : 0,
      gy: Number.isFinite(rot?.beta) ? rot.beta : 0,
      gz: Number.isFinite(rot?.gamma) ? rot.gamma : 0,
    });

    const cutoff = nowMs - this._config.imu.shakeWindowMs;
    while (this._motionSamples.length > 0 && this._motionSamples[0].timestampMs < cutoff) {
      this._motionSamples.shift();
    }

    this._shakeScore = computeShakeScore(this._motionSamples, this._config.imu);
  }

  /**
   * @returns {{ hasImu: boolean, orientation: 'portrait' | 'landscape', rawRollDeg: number, smoothRollDeg: number, pitchDeg: number, cameraAngleGroup: 'eye' | 'low' | 'high', shakeScore: number, isLevelLocked: boolean }}
   */
  getState() {
    return {
      hasImu: this._hasImu,
      orientation: this._orientation,
      rawRollDeg: this._rawRollDeg,
      smoothRollDeg: this._smoothRollDeg,
      pitchDeg: this._pitchDeg,
      cameraAngleGroup: this._cameraAngleGroup,
      shakeScore: this._shakeScore,
      isLevelLocked: this._isLevelLocked,
    };
  }
}
