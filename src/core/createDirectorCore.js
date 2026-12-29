/**
 * Director Core Facade — Single plug-in entry point for Machine B (Layer 5 UI/Canvas & Layer 6 Blind Test).
 *
 * Wires Layers 1–4 together cleanly behind an event/control API.
 * Node-safe: zero top-level DOM/window access.
 */

import { validateConfig, validateVideoRules } from '../contracts/schemas.js';
import { CameraController, computeAspectSampleSize } from '../layer1/camera.js';
import { ImuTracker } from '../layer1/imu.js';
import { FrameLoop } from '../layer1/frameLoop.js';
import { buildCameraFrameMeta } from '../layer1/buildFrameMeta.js';
import { SubjectDetector } from '../layer2/subjects.js';
import { PerceptionPipeline } from '../layer2/perceptionPipeline.js';
import { EvaluationEngine } from '../layer3/evaluationEngine.js';
import { PoseGuidanceEngine } from '../layer4/poseGuidance.js';
import { computePoseMetrics } from '../layer4/poseMetrics.js';
import { generalMode } from '../layer4/modes/general.js';
import { portraitMode } from '../layer4/modes/portrait.js';
import { landscapeMode } from '../layer4/modes/landscape.js';
import { foodMode } from '../layer4/modes/food.js';
import { computeCompositionOverlay } from '../layer4/compositionOverlay.js';

const MODE_REGISTRY = Object.freeze({
  general: generalMode,
  portrait: portraitMode,
  landscape: landscapeMode,
  food: foodMode,
});

const AVAILABLE_MODES = Object.freeze(
  Object.values(MODE_REGISTRY).map(({ id, label }) => ({ id, label }))
);

const VALID_CAMERA_POSE_MODES = Object.freeze([
  'auto',
  'rear',
  'front_handheld',
  'front_tripod',
]);

async function fetchOptionalJson(url, fallbackValue) {
  if (!url || typeof fetch !== 'function') return fallbackValue;
  try {
    const res = await fetch(url);
    if (!res.ok) return fallbackValue;
    return await res.json();
  } catch {
    return fallbackValue;
  }
}

/**
 * Create the pluggable AI Photography Director core instance.
 *
 * @param {Object} [options]
 * @param {HTMLVideoElement | null} [options.videoEl=null]
 * @param {HTMLElement | null} [options.viewportFrameEl=null]
 * @param {string} [options.configUrl='/config.json']
 * @param {string} [options.posesConfigUrl='/poses.config.json']
 * @param {string} [options.rulesUrl='/rules/video-rules.json']
 * @param {(snapshot: Record<string, any>) => void | null} [options.onUpdate=null]
 * @param {(error: Error, context?: string) => void | null} [options.onError=null]
 * @param {(frame: Record<string, any>) => void | null} [options.onRenderFrame=null] - Optional 60 FPS canvas render callback.
 * @param {Function} [options.scorerFn] - Optional Layer 6 ONNX scorer replacement passed to EvaluationEngine.
 */
export function createDirectorCore({
  videoEl = null,
  viewportFrameEl = null,
  configUrl = '/config.json',
  posesConfigUrl = '/poses.config.json',
  rulesUrl = '/rules/video-rules.json',
  onUpdate = null,
  onError = null,
  onRenderFrame = null,
  scorerFn = undefined,
} = {}) {
  let config = null;
  let rules = { version: '0', rules: [] };
  let posesConfig = [];

  /** @type {CameraController | null} */
  let camera = null;
  /** @type {ImuTracker | null} */
  let imu = null;
  /** @type {SubjectDetector | null} */
  let subjectDetector = null;
  /** @type {PerceptionPipeline | null} */
  let perceptionPipeline = null;
  /** @type {EvaluationEngine | null} */
  let evaluationEngine = null;
  /** @type {PoseGuidanceEngine | null} */
  let poseGuidance = null;
  /** @type {FrameLoop | null} */
  let frameLoop = null;
  let unsubscribeDeviceChange = null;
  let unsubscribeTrackEnded = null;

  /** @type {HTMLCanvasElement | null} */
  let subjectCanvas = null;
  /** @type {CanvasRenderingContext2D | null} */
  let subjectCtx = null;

  let initialized = false;
  let running = false;
  let activeModeId = 'general';
  let poseEnabled = false;
  let cameraPoseMode = 'auto';
  let acceptBacklight = false;
  let lastIsPoseLocked = false;
  let lastCameraResetSeq = 0;

  let lastFrameMeta = null;
  let lastPerception = null;
  let lastEvaluation = null;
  let lastPoseFeedback = null;
  let lastPoseMetrics = null;
  let lastVisualGuides = null;
  let lastMetrics = { renderFps: 0, lastAnalysisMs: 0, analysisHz: 0, analysisCount: 0 };
  let lastImuPermission = null;

  const listeners = new Set();

  function reportError(err, context) {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    if (typeof onError === 'function') {
      onError(errorObj, context);
    }
    return errorObj;
  }

  function buildSnapshot() {
    const cameraState = camera ? camera.getState() : null;
    const imuState = imu ? imu.getState() : null;
    return {
      frameMeta: lastFrameMeta,
      perception: lastPerception,
      evaluation: lastEvaluation,
      poseFeedback: lastPoseFeedback,
      poseMetrics: lastPoseMetrics,
      visualGuides: lastVisualGuides,
      metrics: lastMetrics,
      state: {
        initialized,
        running,
        mode: activeModeId,
        poseEnabled,
        cameraPoseMode,
        acceptBacklight,
        cameraState,
        imuState,
        imuPermission: lastImuPermission,
        subjectDetectorStatus: subjectDetector ? subjectDetector.getStatus() : 'idle',
        subjectDetectorError: subjectDetector ? subjectDetector.getError() : null,
        subjectDiagnostics: perceptionPipeline ? perceptionPipeline.getLastDiagnostics() : null,
        sceneDiagnostics: perceptionPipeline ? perceptionPipeline.getLastSceneDiagnostics() : null,
      },
    };
  }

  function emitUpdate() {
    const snapshot = buildSnapshot();
    if (typeof onUpdate === 'function') {
      onUpdate(snapshot);
    }
    for (const listener of listeners) {
      listener(snapshot);
    }
    return snapshot;
  }

  function ensureDeviceChangeSubscription() {
    if (!camera || unsubscribeDeviceChange) return;
    unsubscribeDeviceChange = camera.onDevicesChange(() => {
      emitUpdate();
    });
  }

  function ensureTrackEndedSubscription() {
    if (!camera || unsubscribeTrackEnded || typeof camera.onTrackEnded !== 'function') return;
    unsubscribeTrackEnded = camera.onTrackEnded(() => {
      syncCameraResetSeq();
      emitUpdate();
    });
  }

  function resetAllBuffers() {
    imu?.reset();
    subjectDetector?.resetTracking?.();
    perceptionPipeline?.reset();
    evaluationEngine?.reset();
    poseGuidance?.reset();
    lastIsPoseLocked = false;
    lastFrameMeta = null;
    lastPerception = null;
    lastEvaluation = null;
    lastPoseFeedback = null;
    lastPoseMetrics = null;
    lastVisualGuides = null;
  }

  function syncCameraResetSeq() {
    if (!camera) return;
    const seq = camera.getCameraResetSeq();
    if (seq !== lastCameraResetSeq) {
      lastCameraResetSeq = seq;
      resetAllBuffers();
    }
  }

  function ensureInitialized() {
    if (!initialized || !config || !camera || !imu || !frameLoop) {
      throw new Error('Director core chưa được khởi tạo. Hãy gọi init() trước.');
    }
  }

  function sampleSubjectCanvas(cameraState) {
    if (
      !subjectDetector ||
      subjectDetector.getStatus() !== 'ready' ||
      !videoEl ||
      !videoEl.videoWidth ||
      !videoEl.videoHeight ||
      (typeof videoEl.readyState === 'number' && videoEl.readyState < 2) ||
      typeof document === 'undefined'
    ) {
      return null;
    }

    const rawW = Math.max(1, Math.round(cameraState.analysisSize?.width || config.camera.analysisWidth));
    const rawH = Math.max(1, Math.round(cameraState.analysisSize?.height || config.camera.analysisHeight));
    const maxDim = config.camera.subjectMaxDim;
    const scale = Math.min(1, maxDim / Math.max(rawW, rawH));
    const w = Math.max(1, Math.round(rawW * scale));
    const h = Math.max(1, Math.round(rawH * scale));

    if (!subjectCanvas) {
      subjectCanvas = document.createElement('canvas');
      subjectCtx = subjectCanvas.getContext('2d');
    }
    if (!subjectCtx) return null;

    if (subjectCanvas.width !== w || subjectCanvas.height !== h) {
      subjectCanvas.width = w;
      subjectCanvas.height = h;
    }

    const crop = camera.computeCropRect(videoEl.videoWidth, videoEl.videoHeight);
    if (crop.sw <= 0 || crop.sh <= 0) return null;

    subjectCtx.setTransform(1, 0, 0, 1, 0, 0);
    if (crop.mirrorX) {
      subjectCtx.translate(w, 0);
      subjectCtx.scale(-1, 1);
    }
    subjectCtx.drawImage(videoEl, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);
    subjectCtx.setTransform(1, 0, 0, 1, 0, 0);
    return subjectCanvas;
  }

  function runAnalysisTick() {
    if (!camera || !imu || !perceptionPipeline || !evaluationEngine || !poseGuidance) return;

    syncCameraResetSeq();

    const cameraState = camera.getState();
    const imuState = imu.getState();
    const frameMeta = buildCameraFrameMeta({
      timestampMs: Date.now(),
      cameraState,
      imuState,
    });

    const sampleSize = computeAspectSampleSize(
      config.camera.sampleWidth,
      config.camera.sampleHeight,
      cameraState.analysisSize
    );
    const imageData = camera.sampleCroppedFrame(sampleSize.width, sampleSize.height);
    const imageSource = sampleSubjectCanvas(cameraState);

    const perception = perceptionPipeline.analyze({
      frameMeta,
      imageData,
      imageSource,
      mode: activeModeId,
      hasImu: Boolean(imuState?.hasImu),
    });

    const sceneDiag = perceptionPipeline.getLastSceneDiagnostics();
    const subjectDiag = perceptionPipeline.getLastDiagnostics();
    const isSunsetScene = Boolean(
      sceneDiag && (sceneDiag.skyType === 'sunset' || sceneDiag.sunPointNorm)
    );

    const modeSpec = MODE_REGISTRY[activeModeId] || MODE_REGISTRY.general;
    const evaluation = evaluationEngine.evaluate({
      perception,
      frameMeta,
      modeSpec,
      options: {
        poseEnabled,
        acceptBacklight,
        isPoseLocked: lastIsPoseLocked,
        isSunsetScene,
      },
    });

    const poseFeedback = poseGuidance.update({
      perception,
      evaluation,
      frameMeta,
      enabled: poseEnabled,
      cameraMode: cameraPoseMode,
      rawLandmarks: subjectDiag?.rawLandmarks ?? null,
      diagnostics: subjectDiag ?? null,
    });

    const aw = frameMeta.analysisSize?.width;
    const ah = frameMeta.analysisSize?.height;
    const ar = Number.isFinite(aw) && Number.isFinite(ah) && aw > 0 && ah > 0 ? aw / ah : 1;
    const hasLandmarks =
      perception.subjects.personCount > 0 &&
      Object.keys(perception.subjects.landmarks2D || {}).length > 0;
    const poseMetrics = hasLandmarks
      ? computePoseMetrics(perception.subjects.landmarks2D, {
          aspectRatio: ar,
          minJointVisibility: config.subjects.minJointVisibility,
          poseConfig: config.pose,
        })
      : null;

    const visualGuides = computeCompositionOverlay({
      frameMeta,
      perception,
      evaluation,
      sceneDiagnostics: sceneDiag,
      subjectDiagnostics: subjectDiag,
      config,
    });

    lastIsPoseLocked = poseFeedback.isPoseLocked;
    lastFrameMeta = frameMeta;
    lastPerception = perception;
    lastEvaluation = evaluation;
    lastPoseFeedback = poseFeedback;
    lastPoseMetrics = poseMetrics;
    lastVisualGuides = visualGuides;
    lastMetrics = frameLoop ? frameLoop.getMetrics() : lastMetrics;

    emitUpdate();
  }

  async function init() {
    if (initialized) return buildSnapshot();

    const res = await fetch(configUrl);
    if (!res.ok) {
      throw new Error(`Không tải được ${configUrl} (${res.status})`);
    }
    const loadedConfig = await res.json();
    const cfgCheck = validateConfig(loadedConfig);
    if (!cfgCheck.valid) {
      throw new Error(`Cấu hình config.json không hợp lệ: ${cfgCheck.errors.join('; ')}`);
    }
    config = loadedConfig;
    activeModeId = MODE_REGISTRY[config.scoring.defaultMode]
      ? config.scoring.defaultMode
      : 'general';

    const [rawPoses, rawRules] = await Promise.all([
      fetchOptionalJson(posesConfigUrl, []),
      fetchOptionalJson(rulesUrl, { version: '0', rules: [] }),
    ]);

    posesConfig = Array.isArray(rawPoses)
      ? rawPoses
      : Array.isArray(rawPoses?.poses)
        ? rawPoses.poses
        : [];

    rules = validateVideoRules(rawRules).valid ? rawRules : { version: '0', rules: [] };

    camera = new CameraController({ videoEl, viewportFrameEl, config });
    imu = new ImuTracker(config);
    subjectDetector = new SubjectDetector(config);
    perceptionPipeline = new PerceptionPipeline({ config, subjectDetector });
    evaluationEngine = new EvaluationEngine({ config, scorerFn });
    poseGuidance = new PoseGuidanceEngine({ config, posesConfig });
    lastCameraResetSeq = camera.getCameraResetSeq();

    frameLoop = new FrameLoop({
      analysisIntervalMs: config.loop.analysisIntervalMs,
      onRender: (timestamp, metrics) => {
        lastMetrics = metrics;
        if (typeof onRenderFrame === 'function') {
          onRenderFrame({
            timestamp,
            imuState: imu.getState(),
            cameraState: camera.getState(),
            frameMeta: lastFrameMeta,
            perception: lastPerception,
            evaluation: lastEvaluation,
            poseFeedback: lastPoseFeedback,
            visualGuides: lastVisualGuides,
            metrics,
          });
        }
      },
      onAnalyze: () => {
        try {
          runAnalysisTick();
        } catch (err) {
          reportError(err, 'analyze');
        }
      },
      onMetrics: (metrics) => {
        lastMetrics = metrics;
        emitUpdate();
      },
    });

    ensureDeviceChangeSubscription();
    ensureTrackEndedSubscription();

    initialized = true;
    return emitUpdate();
  }

  async function start({ deviceId } = {}) {
    ensureInitialized();

    const imuPromise = imu.requestPermission();
    const cameraPromise = camera
      .start({ deviceId })
      .then((cameraState) => ({ ok: true, cameraState }))
      .catch((error) => ({ ok: false, error }));

    const [cameraResult, imuPermission] = await Promise.all([cameraPromise, imuPromise]);
    lastImuPermission = imuPermission;

    if (!cameraResult.ok) {
      const err = reportError(cameraResult.error, 'camera_start');
      err.imuPermission = imuPermission;
      throw err;
    }

    ensureDeviceChangeSubscription();
    ensureTrackEndedSubscription();
    syncCameraResetSeq();
    imu.start();
    frameLoop.start();
    running = true;

    // Non-blocking lazy MediaPipe load so offline / Safari iOS WebGL issues never stall startup.
    perceptionPipeline.initSubjects().then(
      () => emitUpdate(),
      () => emitUpdate()
    );

    emitUpdate();
    return {
      cameraState: cameraResult.cameraState,
      imuPermission,
    };
  }

  function stop() {
    running = false;
    frameLoop?.stop();
    imu?.stop();
    camera?.stop();
    subjectDetector?.close();
    if (unsubscribeDeviceChange) {
      unsubscribeDeviceChange();
      unsubscribeDeviceChange = null;
    }
    if (unsubscribeTrackEnded) {
      unsubscribeTrackEnded();
      unsubscribeTrackEnded = null;
    }
    if (initialized) {
      emitUpdate();
    }
  }

  function setMode(modeId) {
    if (!MODE_REGISTRY[modeId]) {
      throw new RangeError(`Mode không hợp lệ: ${modeId}`);
    }
    if (activeModeId !== modeId) {
      activeModeId = modeId;
      lastIsPoseLocked = false;
      perceptionPipeline?.reset();
      emitUpdate();
    }
    return activeModeId;
  }

  function setPoseEnabled(enabled) {
    poseEnabled = Boolean(enabled);
    if (!poseEnabled) {
      lastIsPoseLocked = false;
    }
    emitUpdate();
    return poseEnabled;
  }

  function setCameraPoseMode(mode) {
    if (!VALID_CAMERA_POSE_MODES.includes(mode)) {
      throw new RangeError(`cameraPoseMode không hợp lệ: ${mode}`);
    }
    cameraPoseMode = mode;
    emitUpdate();
    return cameraPoseMode;
  }

  function setAcceptBacklight(accept) {
    acceptBacklight = Boolean(accept);
    emitUpdate();
    return acceptBacklight;
  }

  function cyclePose(step = 1) {
    if (!poseGuidance) return null;
    const nextId = poseGuidance.cyclePose(step);
    if (lastFrameMeta && lastPerception && lastEvaluation) {
      const lastSubjectDiag = perceptionPipeline?.getLastDiagnostics
        ? perceptionPipeline.getLastDiagnostics()
        : null;
      lastPoseFeedback = poseGuidance.update({
        perception: lastPerception,
        evaluation: lastEvaluation,
        frameMeta: lastFrameMeta,
        enabled: poseEnabled,
        cameraMode: cameraPoseMode,
        rawLandmarks: lastSubjectDiag?.rawLandmarks ?? null,
        diagnostics: lastSubjectDiag ?? null,
      });
      lastIsPoseLocked = lastPoseFeedback.isPoseLocked;
    }
    emitUpdate();
    return nextId;
  }

  async function listCameraDevices() {
    if (!camera) return [];
    return camera.listVideoDevices();
  }

  async function selectCameraDevice(deviceId) {
    ensureInitialized();
    const prevFacing = camera.getState().cameraFacing;
    const state = await camera.selectDevice(deviceId);
    if (state.cameraFacing !== prevFacing) {
      cameraPoseMode = 'auto';
    }
    syncCameraResetSeq();
    camera.applyViewportRatio();
    emitUpdate();
    return state;
  }

  async function flipCamera() {
    ensureInitialized();
    const prevFacing = camera.getState().cameraFacing;
    const state = await camera.flipCamera();
    if (state.cameraFacing !== prevFacing) {
      cameraPoseMode = 'auto';
    }
    syncCameraResetSeq();
    camera.applyViewportRatio();
    emitUpdate();
    return state;
  }

  function setAspectRatio(ratioId) {
    ensureInitialized();
    const ratio = camera.setAspectRatio(ratioId);
    emitUpdate();
    return ratio;
  }

  function applyViewportRatio() {
    if (!camera) return null;
    const result = camera.applyViewportRatio();
    emitUpdate();
    return result;
  }

  async function cycleZoom() {
    ensureInitialized();
    const result = await camera.cycleZoom();
    emitUpdate();
    return result;
  }

  async function capture() {
    ensureInitialized();
    const { blob, method } = await camera.captureCleanBlob();
    const frameMeta = buildCameraFrameMeta({
      timestampMs: Date.now(),
      cameraState: camera.getState(),
      imuState: imu.getState(),
    });
    const metrics = frameLoop ? frameLoop.getMetrics() : lastMetrics;
    return {
      blob,
      method,
      frameMeta,
      perception: lastPerception,
      evaluation: lastEvaluation,
      poseFeedback: lastPoseFeedback,
      poseMetrics: lastPoseMetrics,
      metrics,
    };
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('subscribe listener must be a function');
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function getConfig() {
    return config;
  }

  function getRules() {
    return rules;
  }

  function getAvailableModes() {
    return AVAILABLE_MODES.map((m) => ({ ...m }));
  }

  function getCompatiblePoses() {
    if (!poseGuidance) return [];
    return poseGuidance.getCompatiblePoses({
      frameMeta: lastFrameMeta,
      perception: lastPerception,
      cameraMode: cameraPoseMode,
    });
  }

  function getSubjectDetectorStatus() {
    if (!subjectDetector) return 'idle';
    return subjectDetector.getStatus();
  }

  return {
    init,
    start,
    stop,
    setMode,
    setPoseEnabled,
    setCameraPoseMode,
    setAcceptBacklight,
    cyclePose,
    listCameraDevices,
    selectCameraDevice,
    flipCamera,
    setAspectRatio,
    applyViewportRatio,
    cycleZoom,
    capture,
    subscribe,
    getSnapshot,
    getConfig,
    getRules,
    getAvailableModes,
    getCompatiblePoses,
    getSubjectDetectorStatus,
  };
}
