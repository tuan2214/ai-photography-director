/**
 * Layer 2 — Pure 1-Euro adaptive low-pass filter for 2D pose landmarks.
 * Smooths micro-jitter when standing still while staying responsive during fast movement.
 * Zero DOM dependencies, zero hardcoded tuning defaults.
 */

function smoothingFactor(te, cutoff) {
  const r = 2 * Math.PI * cutoff * te;
  return r / (r + 1);
}

function clamp(value, min, max) {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Scalar 1-Euro filter (Casiez et al., CHI 2012).
 */
export class OneEuroFilter1D {
  /**
   * @param {{ minCutoff: number, beta: number, dCutoff: number }} params
   */
  constructor({ minCutoff, beta, dCutoff }) {
    if (!Number.isFinite(minCutoff) || minCutoff <= 0) {
      throw new TypeError('minCutoff must be a positive finite number');
    }
    if (!Number.isFinite(beta) || beta < 0) {
      throw new TypeError('beta must be a non-negative finite number');
    }
    if (!Number.isFinite(dCutoff) || dCutoff <= 0) {
      throw new TypeError('dCutoff must be a positive finite number');
    }
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.reset();
  }

  /** Clear filter state. */
  reset() {
    this._xPrev = null;
    this._dxPrev = 0;
    this._tPrevMs = null;
  }

  /**
   * Filter one scalar sample at `timestampMs`.
   * @param {number} value
   * @param {number} timestampMs
   * @returns {number}
   */
  filter(value, timestampMs) {
    if (!Number.isFinite(value)) {
      return this._xPrev ?? 0;
    }
    if (this._xPrev === null || this._tPrevMs === null || !Number.isFinite(timestampMs)) {
      this._xPrev = value;
      this._dxPrev = 0;
      this._tPrevMs = Number.isFinite(timestampMs) ? timestampMs : 0;
      return value;
    }

    const dtMs = timestampMs - this._tPrevMs;
    if (dtMs <= 0) {
      return this._xPrev;
    }
    const te = dtMs / 1000;

    const aD = smoothingFactor(te, this.dCutoff);
    const dx = (value - this._xPrev) / te;
    const dxHat = aD * dx + (1 - aD) * this._dxPrev;

    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = smoothingFactor(te, cutoff);
    const xHat = a * value + (1 - a) * this._xPrev;

    this._xPrev = xHat;
    this._dxPrev = dxHat;
    this._tPrevMs = timestampMs;
    return xHat;
  }
}

/**
 * Per-landmark 1-Euro filter for normalized `{ x, y, v }` maps.
 */
export class OneEuroLandmarkFilter {
  /**
   * @param {{ minCutoff: number, beta: number, dCutoff: number }} params
   */
  constructor({ minCutoff, beta, dCutoff }) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    /** @type {Map<string, { x: OneEuroFilter1D, y: OneEuroFilter1D, v: OneEuroFilter1D }>} */
    this._filters = new Map();
  }

  /** Clear all per-landmark filter histories. */
  reset() {
    this._filters.clear();
  }

  /**
   * Filter a full normalized landmarks map, dropping histories for absent landmarks.
   * @param {Record<string, { x: number, y: number, v: number }>} landmarks2D
   * @param {number} timestampMs
   * @returns {Record<string, { x: number, y: number, v: number }>}
   */
  filterMap(landmarks2D, timestampMs) {
    if (!landmarks2D || typeof landmarks2D !== 'object') {
      this._filters.clear();
      return {};
    }

    /** @type {Record<string, { x: number, y: number, v: number }>} */
    const out = {};
    const seen = new Set();

    for (const [name, pt] of Object.entries(landmarks2D)) {
      if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      seen.add(name);

      let entry = this._filters.get(name);
      if (!entry) {
        entry = {
          x: new OneEuroFilter1D({
            minCutoff: this.minCutoff,
            beta: this.beta,
            dCutoff: this.dCutoff,
          }),
          y: new OneEuroFilter1D({
            minCutoff: this.minCutoff,
            beta: this.beta,
            dCutoff: this.dCutoff,
          }),
          v: new OneEuroFilter1D({
            minCutoff: this.minCutoff,
            beta: this.beta,
            dCutoff: this.dCutoff,
          }),
        };
        this._filters.set(name, entry);
      }

      const rawV = Number.isFinite(pt.v) ? clamp(pt.v, 0, 1) : 0;
      out[name] = {
        x: clamp(entry.x.filter(pt.x, timestampMs), 0, 1),
        y: clamp(entry.y.filter(pt.y, timestampMs), 0, 1),
        v: clamp(entry.v.filter(rawV, timestampMs), 0, 1),
      };
    }

    for (const key of this._filters.keys()) {
      if (!seen.has(key)) {
        this._filters.delete(key);
      }
    }

    return out;
  }
}
