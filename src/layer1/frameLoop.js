/**
 * Layer 1 — Dual-rate frame loop separating fast rAF overlay rendering
 * from throttled heavy analysis (default ~5 Hz from config.loop.analysisIntervalMs).
 *
 * Node-safe: no top-level DOM/window access.
 */

function nowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

export class FrameLoop {
  /**
   * @param {Object} options
   * @param {number} options.analysisIntervalMs - Minimum interval between heavy analysis runs (ms).
   * @param {(timestamp: number, metrics: { renderFps: number, lastAnalysisMs: number, analysisHz: number, analysisCount: number }) => void} [options.onRender]
   * @param {(timestamp: number) => void | Promise<void>} [options.onAnalyze]
   * @param {(metrics: { renderFps: number, lastAnalysisMs: number, analysisHz: number, analysisCount: number }) => void} [options.onMetrics]
   */
  constructor({ analysisIntervalMs, onRender, onAnalyze, onMetrics } = {}) {
    if (typeof analysisIntervalMs !== 'number' || !Number.isFinite(analysisIntervalMs) || analysisIntervalMs <= 0) {
      throw new RangeError('analysisIntervalMs must be a finite number > 0');
    }
    this._analysisIntervalMs = analysisIntervalMs;
    this._onRender = onRender || null;
    this._onAnalyze = onAnalyze || null;
    this._onMetrics = onMetrics || null;

    this._running = false;
    this._rafId = null;
    this._renderFrameCount = 0;
    this._lastFpsTime = null;
    this._measuredRenderFps = 0;
    this._lastAnalysisTime = null;
    this._lastAnalysisMs = 0;
    this._analysisCount = 0;
    this._analysisWindowCount = 0;
    this._measuredAnalysisHz = 0;
    this._analysisInFlight = false;
    this._boundTick = (now) => this._tick(now);
  }

  start() {
    if (this._running) return;
    if (typeof requestAnimationFrame !== 'function') {
      throw new Error('requestAnimationFrame is not available in this environment');
    }
    this._running = true;
    this._renderFrameCount = 0;
    this._lastFpsTime = null;
    this._lastAnalysisTime = null;
    this._analysisWindowCount = 0;
    this._rafId = requestAnimationFrame(this._boundTick);
  }

  stop() {
    this._running = false;
    if (this._rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._rafId);
    }
    this._rafId = null;
  }

  /**
   * @param {number} ms
   */
  setAnalysisIntervalMs(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
      throw new RangeError('analysisIntervalMs must be a finite number > 0');
    }
    this._analysisIntervalMs = ms;
  }

  /**
   * @returns {{ renderFps: number, lastAnalysisMs: number, analysisHz: number, analysisCount: number }}
   */
  getMetrics() {
    return {
      renderFps: this._measuredRenderFps,
      lastAnalysisMs: this._lastAnalysisMs,
      analysisHz: this._measuredAnalysisHz,
      analysisCount: this._analysisCount,
    };
  }

  /**
   * @param {number} now
   */
  _tick(now) {
    if (!this._running) return;

    if (this._onRender) {
      this._onRender(now, this.getMetrics());
    }

    this._renderFrameCount += 1;
    if (this._lastFpsTime === null) {
      this._lastFpsTime = now;
    }
    const elapsed = now - this._lastFpsTime;
    if (elapsed >= 1000) {
      this._measuredRenderFps = Math.round((this._renderFrameCount * 1000) / elapsed);
      this._measuredAnalysisHz =
        Math.round(((this._analysisWindowCount * 1000) / elapsed) * 10) / 10;
      this._renderFrameCount = 0;
      this._analysisWindowCount = 0;
      this._lastFpsTime = now;
      if (this._onMetrics) {
        this._onMetrics(this.getMetrics());
      }
    }

    if (
      this._onAnalyze &&
      !this._analysisInFlight &&
      (this._lastAnalysisTime === null || now - this._lastAnalysisTime >= this._analysisIntervalMs)
    ) {
      this._lastAnalysisTime = now;
      const t0 = nowMs();
      try {
        const result = this._onAnalyze(now);
        if (result && typeof result.then === 'function') {
          this._analysisInFlight = true;
          result
            .catch(() => {
              // Consumer handles domain errors; keep loop alive.
            })
            .finally(() => {
              this._lastAnalysisMs = Math.max(0, nowMs() - t0);
              this._analysisCount += 1;
              this._analysisWindowCount += 1;
              this._analysisInFlight = false;
            });
        } else {
          this._lastAnalysisMs = Math.max(0, nowMs() - t0);
          this._analysisCount += 1;
          this._analysisWindowCount += 1;
        }
      } catch {
        this._lastAnalysisMs = Math.max(0, nowMs() - t0);
        this._analysisCount += 1;
        this._analysisWindowCount += 1;
      }
    }

    if (this._running) {
      this._rafId = requestAnimationFrame(this._boundTick);
    }
  }
}
