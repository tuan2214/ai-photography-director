/**
 * Layer 1 — Pluggable Camera Controller (Rear / Front / External USB-C Webcam).
 *
 * Node-safe: zero top-level DOM/window/navigator access.
 * Matches CSS `object-fit: cover` + centered CSS zoom crop for analysis sampling
 * and clean overlay-free photo capture.
 */

const FRONT_LABEL_RE = /\b(front|user|selfie|facetime|truedepth)\b/i;
const REAR_LABEL_RE =
  /\b(back|rear|environment|world|ultra\s*wide|telephoto|osmo|dji|action|gopro|insta360|canon|nikon|sony|hasselblad|hdmi|usb|capture|cam\s*link)\b/i;

/**
 * Pure helper computing a square-pixel sample buffer size preserving target crop aspect ratio
 * while keeping total pixel area close to `sampleWidth * sampleHeight`.
 *
 * @param {number} sampleWidth
 * @param {number} sampleHeight
 * @param {{ width?: number, height?: number } | null} [analysisSize=null]
 * @returns {{ width: number, height: number }}
 */
export function computeAspectSampleSize(sampleWidth, sampleHeight, analysisSize = null) {
  const safeW = Number.isFinite(sampleWidth) && sampleWidth > 0 ? sampleWidth : 1;
  const safeH = Number.isFinite(sampleHeight) && sampleHeight > 0 ? sampleHeight : 1;
  const area = safeW * safeH;
  const aw = analysisSize?.width;
  const ah = analysisSize?.height;
  const ratio =
    Number.isFinite(aw) && Number.isFinite(ah) && aw > 0 && ah > 0 ? aw / ah : safeW / safeH;
  const width = Math.max(1, Math.round(Math.sqrt(area * ratio)));
  const height = Math.max(1, Math.round(area / width));
  return { width, height };
}

/**
 * Pure helper computing the centered source crop rectangle inside a video/image
 * matching CSS `object-fit: cover` combined with centered CSS `scale(cssZoomFactor)`.
 *
 * @param {Object} params
 * @param {number} params.videoWidth
 * @param {number} params.videoHeight
 * @param {number} params.targetAspectRatio - Target viewport width / height ratio (> 0).
 * @param {number} [params.cssZoomFactor=1] - CSS zoom scale factor (>= 1 when zoomed in).
 * @returns {{ sx: number, sy: number, sw: number, sh: number }}
 */
export function computeCroppedSourceRect({
  videoWidth,
  videoHeight,
  targetAspectRatio,
  cssZoomFactor = 1,
}) {
  if (
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    !Number.isFinite(targetAspectRatio) ||
    videoWidth <= 0 ||
    videoHeight <= 0 ||
    targetAspectRatio <= 0
  ) {
    return { sx: 0, sy: 0, sw: 0, sh: 0 };
  }

  const videoRatio = videoWidth / videoHeight;
  let coverW;
  let coverH;
  if (videoRatio > targetAspectRatio) {
    coverH = videoHeight;
    coverW = videoHeight * targetAspectRatio;
  } else {
    coverW = videoWidth;
    coverH = videoWidth / targetAspectRatio;
  }

  const zoom = Number.isFinite(cssZoomFactor) && cssZoomFactor > 0 ? cssZoomFactor : 1;
  const sw = Math.min(videoWidth, coverW / zoom);
  const sh = Math.min(videoHeight, coverH / zoom);
  const sx = (videoWidth - sw) / 2;
  const sy = (videoHeight - sh) / 2;

  return { sx, sy, sw, sh };
}

/**
 * Infer `'front' | 'rear'` facing from a MediaDeviceInfo / track label.
 * USB-C action cameras, capture cards, and external webcams default to `'rear'`
 * unless the label explicitly indicates a front/selfie camera.
 *
 * @param {string | null | undefined} label
 * @param {'rear' | 'front'} [fallbackFacing='rear']
 * @returns {'rear' | 'front'}
 */
export function inferCameraFacingFromLabel(label, fallbackFacing = 'rear') {
  if (typeof label !== 'string' || label.trim().length === 0) {
    return fallbackFacing;
  }
  const hasFront = FRONT_LABEL_RE.test(label);
  const hasRear = REAR_LABEL_RE.test(label);
  if (hasFront && !hasRear) return 'front';
  if (hasRear && !hasFront) return 'rear';
  if (hasFront) return 'front';
  return fallbackFacing;
}

/**
 * @param {string} facing
 * @returns {'environment' | 'user'}
 */
function toConstraintFacingMode(facing) {
  return facing === 'user' || facing === 'front' ? 'user' : 'environment';
}

/**
 * @param {string} facing
 * @returns {'rear' | 'front'}
 */
function toSchemaFacing(facing) {
  return facing === 'user' || facing === 'front' ? 'front' : 'rear';
}

/**
 * @param {unknown} err
 * @returns {boolean}
 */
function isSingleIspError(err) {
  return err?.name === 'NotReadableError' || err?.name === 'AbortError';
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {number} quality
 * @returns {Promise<Blob>}
 */
function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Không tạo được ảnh JPEG'))),
      'image/jpeg',
      quality
    );
  });
}

export class CameraController {
  /**
   * @param {Object} options
   * @param {HTMLVideoElement | null} [options.videoEl]
   * @param {HTMLElement | null} [options.viewportFrameEl]
   * @param {Object} options.config
   */
  constructor({ videoEl = null, viewportFrameEl = null, config } = {}) {
    if (!config || !config.camera || !Array.isArray(config.aspectRatios) || config.aspectRatios.length === 0) {
      throw new TypeError('CameraController requires config with camera and aspectRatios');
    }

    this._videoEl = videoEl;
    this._viewportFrameEl = viewportFrameEl;
    this._config = config;

    this._activeStream = null;
    this._activeTrack = null;
    this._hasStartedOnce = false;

    this._constraintFacingMode = toConstraintFacingMode(config.camera.defaultFacingMode);
    this._cameraFacing = toSchemaFacing(this._constraintFacingMode);
    this._isMirrored = this._cameraFacing === 'front';
    this._cameraResetSeq = 0;

    this._deviceId = null;
    this._explicitDeviceId = null;
    this._deviceLabel = null;
    this._lastDevices = [];
    this._deviceChangeListeners = new Set();
    this._deviceChangeBound = false;
    this._trackEndedListeners = new Set();
    this._boundTrack = null;
    this._handlingTrackEnded = false;
    this._lifecycleGen = 0;

    this._activeRatioId = config.defaultAspectRatioId || config.aspectRatios[0].id;
    this._zoomIndex = 0;
    this._zoomLevel = config.camera.zoomLevels[0];
    this._zoomMode = 'css';

    this._sampleCanvas = null;
    this._sampleCtx = null;

    this._wakeLock = null;
    this._visibilityListenerBound = false;
    this._shouldKeepWakeLock = false;

    this._onDeviceChange = async () => {
      const devices = await this.listVideoDevices();
      for (const cb of this._deviceChangeListeners) {
        try {
          cb(devices);
        } catch {
          // Isolate listener errors
        }
      }
    };

    this._onTrackEnded = async (event) => {
      if (this._handlingTrackEnded || !this._activeTrack) return;
      if (event?.target && event.target !== this._activeTrack) return;
      if (this._boundTrack && this._activeTrack !== this._boundTrack) return;

      const gen = this._lifecycleGen;
      const previousDeviceId = this._deviceId;
      const wasExplicitDevice = Boolean(this._explicitDeviceId);
      const fallbackFacingConstraint = toConstraintFacingMode(this._config.camera.defaultFacingMode);
      const fallbackFacing = toSchemaFacing(fallbackFacingConstraint);
      const seqBefore = this._cameraResetSeq;

      this._detachTrackEndedListener();

      let fallbackSucceeded = false;
      let fallbackError = null;

      if (wasExplicitDevice) {
        this._handlingTrackEnded = true;
        try {
          // Clear dead external stream first so failed fallback does not leave an ended track active
          this._stopStreamOnly();
          await this.start({
            facingMode: fallbackFacingConstraint,
            deviceId: null,
            resetZoom: true,
          });
          if (this._lifecycleGen !== gen) {
            this._stopStreamOnly();
            return;
          }
          // Guarantee cameraResetSeq increments when recovering from an ended explicit USB-C device
          if (this._cameraResetSeq === seqBefore) {
            this._cameraResetSeq += 1;
          }
          fallbackSucceeded = true;
        } catch (err) {
          if (this._lifecycleGen !== gen) {
            return;
          }
          fallbackError = err;
          this._stopStreamOnly();
          this._deviceId = null;
          this._deviceLabel = null;
          if (this._videoEl) {
            this._videoEl.srcObject = null;
          }
        } finally {
          this._handlingTrackEnded = false;
        }
      }

      const payload = {
        reason: 'ended',
        previousDeviceId,
        isExplicitDevice: wasExplicitDevice,
        fallbackFacing: wasExplicitDevice ? fallbackFacing : null,
        fallbackAttempted: wasExplicitDevice,
        fallbackSucceeded,
        error: fallbackError,
        cameraState: this.getState(),
      };

      for (const cb of this._trackEndedListeners) {
        try {
          cb(payload);
        } catch {
          // Isolate listener errors
        }
      }
    };

    this._onVisibilityChange = () => {
      if (
        this._shouldKeepWakeLock &&
        this._activeTrack &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        this.acquireWakeLock();
      }
    };

    this._onWakeLockRelease = () => {
      this._wakeLock = null;
    };
  }

  /**
   * List available videoinput devices (phone lenses + USB-C external cameras).
   * Safe when enumerateDevices is unavailable.
   * @returns {Promise<Array<{ deviceId: string, label: string }>>}
   */
  async listVideoDevices() {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.enumerateDevices !== 'function'
    ) {
      return [];
    }
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = all
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId || '',
          label: d.label || `Camera ${idx + 1}`,
        }));
      this._lastDevices = videoInputs;
      return videoInputs;
    } catch {
      return [];
    }
  }

  /**
   * Subscribe to media device plug/unplug events (Spec §10 USB-C hot-plug).
   * @param {(devices: Array<{ deviceId: string, label: string }>) => void} callback
   * @returns {() => void} Unsubscribe function.
   */
  onDevicesChange(callback) {
    if (typeof callback !== 'function') return () => {};
    this._deviceChangeListeners.add(callback);
    this._bindDeviceChangeListener();
    return () => {
      this._deviceChangeListeners.delete(callback);
    };
  }

  /**
   * Subscribe to unexpected active track 'ended' events (e.g., USB-C camera disconnect).
   * @param {(event: { reason: 'ended', previousDeviceId: string | null, isExplicitDevice: boolean, fallbackFacing: 'rear' | 'front' | null, fallbackAttempted: boolean, fallbackSucceeded: boolean, error: unknown, cameraState: ReturnType<CameraController['getState']> }) => void} callback
   * @returns {() => void} Unsubscribe function.
   */
  onTrackEnded(callback) {
    if (typeof callback !== 'function') return () => {};
    this._trackEndedListeners.add(callback);
    this._attachTrackEndedListener(this._activeTrack);
    return () => {
      this._trackEndedListeners.delete(callback);
    };
  }

  _attachTrackEndedListener(track) {
    if (this._boundTrack === track) return;
    this._detachTrackEndedListener();
    if (track && typeof track.addEventListener === 'function') {
      track.addEventListener('ended', this._onTrackEnded);
      this._boundTrack = track;
    }
  }

  _detachTrackEndedListener() {
    if (!this._boundTrack) return;
    const prev = this._boundTrack;
    this._boundTrack = null;
    if (typeof prev.removeEventListener === 'function') {
      prev.removeEventListener('ended', this._onTrackEnded);
    }
  }

  _buildVideoConstraints({ deviceId = null, facingMode = null } = {}) {
    const constraints = {
      width: { ideal: this._config.camera.idealWidth },
      height: { ideal: this._config.camera.idealHeight },
    };
    if (deviceId) {
      constraints.deviceId = { exact: deviceId };
    } else {
      constraints.facingMode = { ideal: toConstraintFacingMode(facingMode) };
    }
    return constraints;
  }

  _bindDeviceChangeListener() {
    if (
      this._deviceChangeBound ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.addEventListener
    ) {
      return;
    }
    navigator.mediaDevices.addEventListener('devicechange', this._onDeviceChange);
    this._deviceChangeBound = true;
  }

  _unbindDeviceChangeListener() {
    if (
      !this._deviceChangeBound ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.removeEventListener
    ) {
      return;
    }
    navigator.mediaDevices.removeEventListener('devicechange', this._onDeviceChange);
    this._deviceChangeBound = false;
  }

  _stopStreamOnly() {
    // Detach before stopping so intentional stops never fire unexpected-end fallback
    this._detachTrackEndedListener();
    if (this._activeStream) {
      this._activeStream.getTracks().forEach((track) => track.stop());
      this._activeStream = null;
      this._activeTrack = null;
    }
    this._explicitDeviceId = null;
  }

  /**
   * Start or restart camera stream with optional facingMode or exact external deviceId.
   * Preserves the active stream and state if acquiring the new stream fails.
   * Increments `cameraResetSeq` whenever facing or device source changes after first start.
   * @param {{ facingMode?: string, deviceId?: string | null, resetZoom?: boolean }} [options]
   * @returns {Promise<ReturnType<CameraController['getState']>>}
   */
  async start({ facingMode, deviceId, resetZoom = false } = {}) {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      throw new Error('Trình duyệt không hỗ trợ camera');
    }

    const callGen = this._lifecycleGen;
    const prevFacing = this._cameraFacing;
    const prevConstraintFacing = this._constraintFacingMode;
    const prevDeviceId = this._deviceId;
    const prevExplicitDeviceId = this._explicitDeviceId;
    const prevDeviceLabel = this._deviceLabel;
    const prevStream = this._activeStream;

    const useDeviceId = typeof deviceId === 'string' && deviceId.length > 0 ? deviceId : null;
    const nextConstraintFacing =
      facingMode !== undefined ? toConstraintFacingMode(facingMode) : this._constraintFacingMode;

    const videoConstraints = this._buildVideoConstraints({
      deviceId: useDeviceId,
      facingMode: nextConstraintFacing,
    });

    let stream;
    let resolvedDeviceId = useDeviceId;
    let fellBackFromMissingDevice = false;
    let prevStreamStopped = false;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });
    } catch (err) {
      const isMissingDevice =
        useDeviceId && (err?.name === 'OverconstrainedError' || err?.name === 'NotFoundError');
      const shouldRetrySingleIsp = Boolean(prevStream) && isSingleIspError(err);

      if (isMissingDevice) {
        // Graceful fallback when an external USB-C camera was unplugged
        fellBackFromMissingDevice = true;
        resolvedDeviceId = null;
        const fallbackFacing = toConstraintFacingMode(this._config.camera.defaultFacingMode);
        stream = await navigator.mediaDevices.getUserMedia({
          video: this._buildVideoConstraints({ facingMode: fallbackFacing }),
          audio: false,
        });
      } else if (shouldRetrySingleIsp) {
        // Single-ISP mobile hardware: release active stream before retrying target constraints
        this._detachTrackEndedListener();
        prevStream.getTracks().forEach((track) => track.stop());
        prevStreamStopped = true;
        this._activeStream = null;
        this._activeTrack = null;

        const retryDelayMs = this._config.camera.singleIspRetryDelayMs;
        if (retryDelayMs > 0) {
          await sleep(retryDelayMs);
        }
        if (this._lifecycleGen !== callGen) {
          throw err;
        }

        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: videoConstraints,
            audio: false,
          });
        } catch {
          if (this._lifecycleGen !== callGen) {
            throw err;
          }
          // Best-effort rollback to prior stream constraints so the viewfinder is not stranded black
          const rollbackConstraints = prevExplicitDeviceId
            ? this._buildVideoConstraints({ deviceId: prevExplicitDeviceId })
            : this._buildVideoConstraints({ facingMode: toConstraintFacingMode(prevFacing) });
          let restoredStream = null;
          try {
            restoredStream = await navigator.mediaDevices.getUserMedia({
              video: rollbackConstraints,
              audio: false,
            });
          } catch {
            restoredStream = null;
          }

          if (restoredStream) {
            if (this._lifecycleGen !== callGen) {
              restoredStream.getTracks().forEach((track) => track.stop());
              throw err;
            }
            const restoredTrack = restoredStream.getVideoTracks()[0] || null;
            const restoredSettings = restoredTrack?.getSettings ? restoredTrack.getSettings() : {};
            this._activeStream = restoredStream;
            this._activeTrack = restoredTrack;
            this._deviceId = prevExplicitDeviceId || restoredSettings.deviceId || prevDeviceId;
            this._explicitDeviceId = prevExplicitDeviceId;
            this._deviceLabel = prevDeviceLabel;
            this._cameraFacing = prevFacing;
            this._constraintFacingMode = prevConstraintFacing;
            this._isMirrored = prevFacing === 'front';
            this._attachTrackEndedListener(restoredTrack);

            if (this._videoEl) {
              this._videoEl.srcObject = restoredStream;
              if (typeof this._videoEl.play === 'function') {
                try {
                  await this._videoEl.play();
                } catch {
                  // Keep restored stream active even if autoplay rejects
                }
              }
            }
            if (this._lifecycleGen !== callGen) {
              throw err;
            }
            await this.setZoomLevel(this._zoomLevel);
            if (this._lifecycleGen !== callGen) {
              throw err;
            }
            this.applyViewportRatio();
          } else {
            this._detachTrackEndedListener();
            this._activeStream = null;
            this._activeTrack = null;
            this._explicitDeviceId = null;
            this._deviceId = null;
            this._deviceLabel = null;
            if (this._videoEl) {
              this._videoEl.srcObject = null;
            }
          }
          throw err;
        }
      } else {
        throw err;
      }
    }

    if (this._lifecycleGen !== callGen) {
      stream.getTracks().forEach((track) => track.stop());
      return this.getState();
    }

    const nextTrack = stream.getVideoTracks()[0] || null;
    const trackSettings = nextTrack?.getSettings ? nextTrack.getSettings() : {};
    const trackLabel = nextTrack?.label || null;
    const devices = await this.listVideoDevices();
    if (this._lifecycleGen !== callGen) {
      stream.getTracks().forEach((track) => track.stop());
      return this.getState();
    }
    const matchedDevice =
      resolvedDeviceId
        ? devices.find((d) => d.deviceId === resolvedDeviceId)
        : trackSettings.deviceId
          ? devices.find((d) => d.deviceId === trackSettings.deviceId)
          : null;

    const nextDeviceId = resolvedDeviceId || trackSettings.deviceId || null;
    const nextExplicitDeviceId = useDeviceId && !fellBackFromMissingDevice ? resolvedDeviceId : null;
    const nextDeviceLabel = trackLabel || matchedDevice?.label || null;

    let resolvedConstraintFacing;
    let nextCameraFacing;
    if (useDeviceId && !fellBackFromMissingDevice) {
      nextCameraFacing = inferCameraFacingFromLabel(nextDeviceLabel, 'rear');
      resolvedConstraintFacing = toConstraintFacingMode(nextCameraFacing);
    } else if (trackSettings.facingMode === 'user' || trackSettings.facingMode === 'environment') {
      resolvedConstraintFacing = trackSettings.facingMode;
      nextCameraFacing = toSchemaFacing(trackSettings.facingMode);
    } else {
      resolvedConstraintFacing = fellBackFromMissingDevice
        ? toConstraintFacingMode(this._config.camera.defaultFacingMode)
        : nextConstraintFacing;
      nextCameraFacing = toSchemaFacing(resolvedConstraintFacing);
    }

    const nextIsMirrored = nextCameraFacing === 'front';
    const nextZoomIndex = resetZoom ? 0 : this._zoomIndex;
    const nextZoomLevel = resetZoom ? this._config.camera.zoomLevels[0] : this._zoomLevel;

    // Commit-after-success: stop prior stream only once the replacement stream is live
    // (skipped when single-ISP retry already stopped prevStream).
    if (!prevStreamStopped && prevStream && prevStream !== stream) {
      this._detachTrackEndedListener();
      prevStream.getTracks().forEach((track) => track.stop());
    }

    this._activeStream = stream;
    this._activeTrack = nextTrack;
    this._deviceId = nextDeviceId;
    this._explicitDeviceId = nextExplicitDeviceId;
    this._deviceLabel = nextDeviceLabel;
    this._constraintFacingMode = resolvedConstraintFacing;
    this._cameraFacing = nextCameraFacing;
    this._isMirrored = nextIsMirrored;
    this._zoomIndex = nextZoomIndex;
    this._zoomLevel = nextZoomLevel;
    this._attachTrackEndedListener(nextTrack);

    const sourceChanged =
      this._hasStartedOnce && (nextCameraFacing !== prevFacing || nextDeviceId !== prevDeviceId);
    if (sourceChanged) {
      this._cameraResetSeq += 1;
    }
    this._hasStartedOnce = true;

    if (this._videoEl) {
      this._videoEl.srcObject = stream;
      if (typeof this._videoEl.play === 'function') {
        await this._videoEl.play();
      }
    }

    this._bindDeviceChangeListener();
    await this.setZoomLevel(this._zoomLevel);
    this.applyViewportRatio();

    if (this._config.camera.enableWakeLock) {
      this._shouldKeepWakeLock = true;
      await this.acquireWakeLock();
    }

    return this.getState();
  }

  /**
   * Toggle rear ↔ front camera, clear explicit deviceId, reset zoom, increment cameraResetSeq on success.
   * @returns {Promise<ReturnType<CameraController['getState']>>}
   */
  async flipCamera() {
    const nextFacing = this._cameraFacing === 'rear' ? 'user' : 'environment';
    return this.start({ facingMode: nextFacing, deviceId: null, resetZoom: true });
  }

  /**
   * Select a specific video input device (e.g., USB-C Action Cam / HDMI capture card).
   * Increments cameraResetSeq, resets zoom, and restarts stream on success.
   * @param {string | null} deviceId
   * @returns {Promise<ReturnType<CameraController['getState']>>}
   */
  async selectDevice(deviceId) {
    if (!deviceId) {
      const defaultFacing = toConstraintFacingMode(this._config.camera.defaultFacingMode);
      return this.start({ facingMode: defaultFacing, deviceId: null, resetZoom: true });
    }
    return this.start({ deviceId, resetZoom: true });
  }

  /**
   * @param {string} ratioId
   * @returns {{ id: string, label: string, ratio: number }}
   */
  setAspectRatio(ratioId) {
    const found = this._config.aspectRatios.find((r) => r.id === ratioId);
    if (found) {
      this._activeRatioId = found.id;
      this.applyViewportRatio();
    }
    return this.getActiveAspectRatio();
  }

  /**
   * @returns {{ id: string, label: string, ratio: number }}
   */
  getActiveAspectRatio() {
    const found =
      this._config.aspectRatios.find((r) => r.id === this._activeRatioId) ||
      this._config.aspectRatios[0];
    return { id: found.id, label: found.label, ratio: found.ratio };
  }

  /**
   * Determine portrait vs landscape effective width/height aspect ratio for the active preset.
   * Matches existing portrait/landscape rule: `stageH >= stageW ? item.ratio : 1 / item.ratio`.
   * @param {number} [refW]
   * @param {number} [refH]
   * @returns {number}
   */
  _getEffectiveTargetRatio(refW, refH) {
    const item = this.getActiveAspectRatio();
    const stageEl = this._viewportFrameEl?.parentElement || this._viewportFrameEl;
    if (stageEl && typeof stageEl.getBoundingClientRect === 'function') {
      const rect = stageEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return rect.height >= rect.width ? item.ratio : 1 / item.ratio;
      }
    }
    if (Number.isFinite(refW) && Number.isFinite(refH) && refW > 0 && refH > 0) {
      return refH >= refW ? item.ratio : 1 / item.ratio;
    }
    if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerHeight > 0) {
      return window.innerHeight >= window.innerWidth ? item.ratio : 1 / item.ratio;
    }
    return item.ratio;
  }

  /**
   * Resize `viewportFrameEl` inside its parent stage to match the active aspect ratio
   * for portrait or landscape orientation.
   * @returns {{ width: number, height: number } | null}
   */
  applyViewportRatio() {
    if (!this._viewportFrameEl) return null;
    const stageEl = this._viewportFrameEl.parentElement;
    if (!stageEl || typeof stageEl.getBoundingClientRect !== 'function') return null;
    const stageRect = stageEl.getBoundingClientRect();
    if (!stageRect.width || !stageRect.height) return null;

    const targetRatio = this._getEffectiveTargetRatio(stageRect.width, stageRect.height);
    let frameW = stageRect.width;
    let frameH = frameW / targetRatio;
    if (frameH > stageRect.height) {
      frameH = stageRect.height;
      frameW = frameH * targetRatio;
    }

    const width = Math.round(frameW);
    const height = Math.round(frameH);
    this._viewportFrameEl.style.width = `${width}px`;
    this._viewportFrameEl.style.height = `${height}px`;
    return { width, height };
  }

  /**
   * Cycle to the next configured zoom level.
   * @returns {Promise<{ zoomFactor: number, zoomMode: 'native' | 'css' }>}
   */
  async cycleZoom() {
    const levels = this._config.camera.zoomLevels;
    this._zoomIndex = (this._zoomIndex + 1) % levels.length;
    return this.setZoomLevel(levels[this._zoomIndex]);
  }

  /**
   * Apply a requested zoom level via native track constraints when supported,
   * falling back to centered CSS transform scale.
   * @param {number} level
   * @returns {Promise<{ zoomFactor: number, zoomMode: 'native' | 'css' }>}
   */
  async setZoomLevel(level) {
    const safeLevel =
      typeof level === 'number' && Number.isFinite(level) && level > 0
        ? level
        : this._config.camera.zoomLevels[0];
    this._zoomLevel = safeLevel;

    const idx = this._config.camera.zoomLevels.indexOf(safeLevel);
    if (idx >= 0) this._zoomIndex = idx;

    const caps = this._activeTrack?.getCapabilities ? this._activeTrack.getCapabilities() : null;
    if (caps?.zoom && typeof this._activeTrack.applyConstraints === 'function') {
      const clamped = Math.min(Math.max(safeLevel, caps.zoom.min), caps.zoom.max);
      try {
        await this._activeTrack.applyConstraints({ advanced: [{ zoom: clamped }] });
        this._zoomMode = 'native';
        this._zoomLevel = clamped;
        this._applyVideoTransform(1);
        return { zoomFactor: this._zoomLevel, zoomMode: this._zoomMode };
      } catch {
        // Fall through to CSS zoom fallback
      }
    }

    this._zoomMode = 'css';
    this._applyVideoTransform(safeLevel);
    return { zoomFactor: this._zoomLevel, zoomMode: this._zoomMode };
  }

  /**
   * @param {number} cssScale
   */
  _applyVideoTransform(cssScale) {
    if (!this._videoEl?.style) return;
    const sx = this._isMirrored ? -cssScale : cssScale;
    this._videoEl.style.transform = `scale(${sx}, ${cssScale})`;
  }

  /**
   * Compute crop rectangle on the given source dimensions matching active viewport aspect ratio
   * and CSS zoom (native zoom is already cropped by sensor/ISP).
   * @param {number} videoW
   * @param {number} videoH
   * @returns {{ sx: number, sy: number, sw: number, sh: number, mirrorX: boolean }}
   */
  computeCropRect(videoW, videoH) {
    const targetAspectRatio = this._getEffectiveTargetRatio(videoW, videoH);
    const cssZoomFactor = this._zoomMode === 'css' ? this._zoomLevel : 1;
    const rect = computeCroppedSourceRect({
      videoWidth: videoW,
      videoHeight: videoH,
      targetAspectRatio,
      cssZoomFactor,
    });
    return { ...rect, mirrorX: this._isMirrored };
  }

  /**
   * Sample the current cropped, zoomed (and mirrored if front) frame into a reused
   * offscreen canvas for Layer 2 analysis (default config.camera.sampleWidth x sampleHeight).
   *
   * @param {number} [targetW]
   * @param {number} [targetH]
   * @returns {{ width: number, height: number, data: Uint8ClampedArray, canvas: HTMLCanvasElement } | null}
   */
  sampleCroppedFrame(targetW, targetH) {
    if (
      !this._videoEl ||
      !this._videoEl.videoWidth ||
      !this._videoEl.videoHeight ||
      (typeof this._videoEl.readyState === 'number' && this._videoEl.readyState < 2) ||
      typeof document === 'undefined'
    ) {
      return null;
    }

    const w =
      typeof targetW === 'number' && Number.isFinite(targetW) && targetW > 0
        ? Math.round(targetW)
        : this._config.camera.sampleWidth;
    const h =
      typeof targetH === 'number' && Number.isFinite(targetH) && targetH > 0
        ? Math.round(targetH)
        : this._config.camera.sampleHeight;

    if (!this._sampleCanvas) {
      this._sampleCanvas = document.createElement('canvas');
      this._sampleCtx = this._sampleCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!this._sampleCtx) return null;

    if (this._sampleCanvas.width !== w || this._sampleCanvas.height !== h) {
      this._sampleCanvas.width = w;
      this._sampleCanvas.height = h;
    }

    const crop = this.computeCropRect(this._videoEl.videoWidth, this._videoEl.videoHeight);
    if (crop.sw <= 0 || crop.sh <= 0) return null;

    const ctx = this._sampleCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (crop.mirrorX) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(this._videoEl, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    const imageData = ctx.getImageData(0, 0, w, h);
    return {
      width: w,
      height: h,
      data: imageData.data,
      canvas: this._sampleCanvas,
    };
  }

  /**
   * Capture a clean (overlay-free) JPEG blob cropped to active aspect ratio, zoomed,
   * and mirrored horizontally when using a front camera.
   * Prefers ImageCapture.takePhoto() when available; returns the original blob only when
   * aspect matches and neither CSS zoom nor mirroring needs to be baked in.
   *
   * @returns {Promise<{ blob: Blob, method: string }>}
   */
  async captureCleanBlob() {
    const jpegQuality = this._config.camera.jpegQuality;
    const aspectMatchEpsilon = this._config.camera.aspectMatchEpsilon;
    const cssZoomFactor = this._zoomMode === 'css' ? this._zoomLevel : 1;
    const needsZoomBake = this._zoomMode === 'css' && Math.abs(cssZoomFactor - 1) > aspectMatchEpsilon;
    const needsMirror = this._isMirrored;

    if (
      typeof window !== 'undefined' &&
      typeof window.ImageCapture === 'function' &&
      this._activeTrack &&
      typeof document !== 'undefined'
    ) {
      try {
        const imageCapture = new window.ImageCapture(this._activeTrack);
        const rawBlob = await imageCapture.takePhoto();
        if (rawBlob && rawBlob.size > 0) {
          if (typeof createImageBitmap === 'function') {
            let bmp = null;
            try {
              bmp = await createImageBitmap(rawBlob);
              const targetRatio = this._getEffectiveTargetRatio(bmp.width, bmp.height);
              const blobRatio = bmp.width / bmp.height;
              const aspectMatches = Math.abs(blobRatio - targetRatio) <= aspectMatchEpsilon;

              if (aspectMatches && !needsZoomBake && !needsMirror) {
                return { blob: rawBlob, method: 'ImageCapture' };
              }

              const crop = computeCroppedSourceRect({
                videoWidth: bmp.width,
                videoHeight: bmp.height,
                targetAspectRatio: targetRatio,
                cssZoomFactor,
              });
              const outW = Math.max(1, Math.round(crop.sw));
              const outH = Math.max(1, Math.round(crop.sh));
              const off = document.createElement('canvas');
              off.width = outW;
              off.height = outH;
              const offCtx = off.getContext('2d');
              if (offCtx) {
                if (needsMirror) {
                  offCtx.translate(outW, 0);
                  offCtx.scale(-1, 1);
                }
                offCtx.drawImage(bmp, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);
                const croppedBlob = await canvasToJpegBlob(off, jpegQuality);
                return { blob: croppedBlob, method: `ImageCapture ${outW}×${outH}` };
              }
            } finally {
              bmp?.close?.();
            }
          } else if (!needsZoomBake && !needsMirror && this._videoEl?.videoWidth && this._videoEl?.videoHeight) {
            const targetRatio = this._getEffectiveTargetRatio(
              this._videoEl.videoWidth,
              this._videoEl.videoHeight
            );
            const videoRatio = this._videoEl.videoWidth / this._videoEl.videoHeight;
            if (Math.abs(videoRatio - targetRatio) <= aspectMatchEpsilon) {
              return { blob: rawBlob, method: 'ImageCapture' };
            }
          }
        }
      } catch {
        // Fallback to <video> offscreen canvas capture (Safari iOS / unsupported ImageCapture)
      }
    }

    if (typeof document === 'undefined') {
      throw new Error('Không hỗ trợ chụp khung hình trong môi trường không có DOM');
    }

    const vw = this._videoEl?.videoWidth || 0;
    const vh = this._videoEl?.videoHeight || 0;
    if (!vw || !vh) {
      throw new Error('Video chưa sẵn sàng');
    }

    const crop = this.computeCropRect(vw, vh);
    const outW = Math.max(1, Math.round(crop.sw));
    const outH = Math.max(1, Math.round(crop.sh));
    const off = document.createElement('canvas');
    off.width = outW;
    off.height = outH;
    const offCtx = off.getContext('2d');
    if (!offCtx) {
      throw new Error('Không khởi tạo được canvas chụp ảnh');
    }

    if (crop.mirrorX) {
      offCtx.translate(outW, 0);
      offCtx.scale(-1, 1);
    }
    offCtx.drawImage(this._videoEl, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, outW, outH);

    const blob = await canvasToJpegBlob(off, jpegQuality);
    return { blob, method: `video ${outW}×${outH}` };
  }

  /**
   * Request Screen Wake Lock when enabled in config. Safe no-op on unsupported browsers.
   * @returns {Promise<boolean>}
   */
  async acquireWakeLock() {
    if (!this._config.camera.enableWakeLock) return false;
    if (
      typeof navigator === 'undefined' ||
      !navigator.wakeLock ||
      typeof navigator.wakeLock.request !== 'function'
    ) {
      return false;
    }

    if (!this._visibilityListenerBound && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
      this._visibilityListenerBound = true;
    }

    if (this._wakeLock) return true;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      sentinel.addEventListener?.('release', this._onWakeLockRelease);
      this._wakeLock = sentinel;
      return true;
    } catch {
      this._wakeLock = null;
      return false;
    }
  }

  /**
   * Release Screen Wake Lock and remove visibilitychange listener.
   * @returns {Promise<void>}
   */
  async releaseWakeLock() {
    this._shouldKeepWakeLock = false;
    if (this._visibilityListenerBound && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
      this._visibilityListenerBound = false;
    }
    if (this._wakeLock) {
      const sentinel = this._wakeLock;
      this._wakeLock = null;
      try {
        await sentinel.release();
      } catch {
        // Ignore release errors when already released by browser
      }
    }
  }

  /**
   * @returns {number}
   */
  getCameraResetSeq() {
    return this._cameraResetSeq;
  }

  /**
   * Return current camera state snapshot used by buildCameraFrameMeta & debug panels.
   */
  getState() {
    const settings = this._activeTrack?.getSettings ? this._activeTrack.getSettings() : {};
    const caps = this._activeTrack?.getCapabilities ? this._activeTrack.getCapabilities() : null;
    const videoWidth = this._videoEl?.videoWidth || settings.width || 0;
    const videoHeight = this._videoEl?.videoHeight || settings.height || 0;
    const capsMaxWidth = caps?.width?.max || 0;
    const capsMaxHeight = caps?.height?.max || 0;
    const trackFps = typeof settings.frameRate === 'number' ? settings.frameRate : 0;

    const targetRatio = this._getEffectiveTargetRatio(videoWidth, videoHeight);
    const longAnalysisEdge = Math.max(
      this._config.camera.analysisWidth,
      this._config.camera.analysisHeight
    );
    const analysisSize =
      targetRatio >= 1
        ? { width: Math.round(longAnalysisEdge), height: Math.max(1, Math.round(longAnalysisEdge / targetRatio)) }
        : { width: Math.max(1, Math.round(longAnalysisEdge * targetRatio)), height: Math.round(longAnalysisEdge) };

    const cropForCapture =
      videoWidth > 0 && videoHeight > 0 ? this.computeCropRect(videoWidth, videoHeight) : null;
    const captureMaxSize = cropForCapture
      ? { width: Math.max(0, Math.round(cropForCapture.sw)), height: Math.max(0, Math.round(cropForCapture.sh)) }
      : { width: Math.round(capsMaxWidth), height: Math.round(capsMaxHeight) };

    return {
      cameraFacing: this._cameraFacing,
      isMirrored: this._isMirrored,
      cameraResetSeq: this._cameraResetSeq,
      aspectRatio: this.getActiveAspectRatio().id,
      zoomFactor: this._zoomLevel,
      zoomMode: this._zoomMode,
      deviceId: this._deviceId,
      deviceLabel: this._deviceLabel,
      analysisSize,
      captureMaxSize,
      trackFps,
      videoWidth,
      videoHeight,
      capsMaxWidth,
      capsMaxHeight,
      wakeLockActive: Boolean(this._wakeLock),
    };
  }

  /**
   * Stop stream, release Wake Lock, and detach devicechange listeners.
   */
  stop() {
    this._lifecycleGen += 1;
    this._stopStreamOnly();
    this._unbindDeviceChangeListener();
    void this.releaseWakeLock();
  }
}
