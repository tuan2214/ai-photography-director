// Machine B entry: plugs Layer 5 (UI/Canvas + Huawei Double-Stroke SVG) and Layer 6 (Blind Test)
// cleanly into Machine A's `createDirectorCore()` without modifying `src/layer1..4` or `src/core`.
import './style.css';
import { createDirectorCore } from './core/createDirectorCore.js';
import { createPoseSvgStore } from './layer5/poseSvgLoader.js';
import { DEFAULT_UI_CONFIG, createCanvasRenderer } from './layer5/canvasRenderer.js';
import { createControlsUI } from './layer5/controls.js';
import { createSessionLogger } from './layer6/sessionLogger.js';
import { createBlindTestModal } from './layer6/blindTestModal.js';

async function loadOptionalUiConfig(url = '/ui.config.json') {
  try {
    const res = await fetch(url);
    if (!res.ok) return DEFAULT_UI_CONFIG;
    return await res.json();
  } catch {
    return DEFAULT_UI_CONFIG;
  }
}

const uiState = {
  showGrid: true,
  guidanceHidden: false,
  showDebug: false,
};
const notes = {
  lastCaptureNote: '',
  lastErrorNote: '',
};

let uiConfig = DEFAULT_UI_CONFIG;
let availableDevices = [];

const poseSvgStore = createPoseSvgStore({ posesConfigUrl: '/poses.config.json' });
const ui = createControlsUI({
  rootEl: document.querySelector('#app'),
  uiConfig,
});
const { el } = ui;

const renderer = createCanvasRenderer({
  canvasEl: el.canvasEl,
  uiConfig,
  poseSvgStore,
});

const sessionLogger = createSessionLogger({
  storageKey: uiConfig.blindTest.storageKey,
  targetPairs: uiConfig.blindTest.targetPairs,
});

const core = createDirectorCore({
  videoEl: el.videoEl,
  viewportFrameEl: el.viewportFrame,
  configUrl: '/config.json',
  posesConfigUrl: '/poses.config.json',
  rulesUrl: '/rules/video-rules.json',
  onRenderFrame: (frame) => {
    if (el.cameraStage.hidden) return;

    // Xây dựng visualGuides cho Layer 5 từ dữ liệu lõi đã có (không sửa src/core).
    const { perception, evaluation, frameMeta, config } = frame;
    const mode = evaluation ? evaluation.mode : null;
    const modeCfg = config?.modes?.[mode] || config?.modes?.general || {};
    const thirdTargets = Array.isArray(modeCfg.thirdTargets) && modeCfg.thirdTargets.length > 0
      ? modeCfg.thirdTargets
      : [0.3333, 0.6667];

    const g = perception?.geometry;
    const s = perception?.subjects;
    const sceneDiag = perception?.sceneDiagnostics;

    const horizonDeg = g?.horizonDeg;
    const horizonYNorm = g?.horizonYNorm;
    const detectedAngleDeg = g?.horizonRollDeg ?? g?.horizonDeg;
    const horizonSource = g?.horizonSource;
    const horizonScore = evaluation?.scores?.horizon;
    const horizonAligned = Number.isFinite(horizonScore) ? horizonScore >= 0.8 : null;

    const primaryBox = s?.primaryBoxNorm;
    let targetPointNorm = null;
    if (primaryBox && Number.isFinite(primaryBox.x) && Number.isFinite(primaryBox.y) && Number.isFinite(primaryBox.w) && Number.isFinite(primaryBox.h)) {
      targetPointNorm = {
        x: primaryBox.x + primaryBox.w / 2,
        y: primaryBox.y + primaryBox.h / 2,
      };
    }

    const subjectBoxes = [];
    if (primaryBox) {
      subjectBoxes.push({
        role: s?.foodBoxNorm ? 'food' : 'person',
        box: primaryBox,
        aligned: s?.primaryAligned === true || horizonAligned === true,
        clipped: Array.isArray(s?.clippedJoints) && s.clippedJoints.length > 0,
      });
    }

    const visualGuides = {
      mode,
      sceneContext: sceneDiag?.sceneContext || null,
      grid: { thirdsX: thirdTargets, thirdsY: thirdTargets },
      horizonGuide: Number.isFinite(horizonYNorm)
        ? {
            detectedYNorm: horizonYNorm,
            targetYNorm: horizonYNorm,
            detectedAngleDeg,
            horizonSource,
            aligned: horizonAligned,
            direction: horizonDeg !== null && horizonDeg !== undefined && Math.abs(horizonDeg) > 1.5
              ? (horizonDeg > 0 ? 'down' : 'up')
              : null,
          }
        : null,
      sunGuide: sceneDiag?.sunPointNorm
        ? {
            currentNorm: sceneDiag.sunPointNorm,
            targetNorm: { x: thirdTargets[0], y: 0.5 },
            aligned: sceneDiag.sunPointNorm.aligned === true,
          }
        : null,
      foregroundCue: sceneDiag?.needsForeground === true
        ? { needsForeground: true, zoneYStart: 0.85 }
        : null,
      subjectBoxes: subjectBoxes.length > 0 ? subjectBoxes : null,
      targetPointNorm,
      pitchGuide: sceneDiag?.pitchDeg !== undefined
        ? {
            pitchDeg: sceneDiag.pitchDeg,
            targetPitchDeg: 45,
            aligned: sceneDiag.pitchAligned === true,
            inFlatLay: sceneDiag.inFlatLay === true,
          }
        : null,
    };

    renderer.render({
      timestamp: frame.timestamp,
      imuState: frame.imuState,
      perception: frame.perception,
      evaluation: frame.evaluation,
      poseFeedback: frame.poseFeedback,
      config: core.getConfig(),
      options: {
        showGrid: uiState.showGrid,
        guidanceHidden: uiState.guidanceHidden,
      },
      visualGuides,
    });
  },
  onUpdate: (snapshot) => {
    if (!el.cameraStage.hidden) {
      sessionLogger.recordTelemetry(snapshot);
      ui.updateFromSnapshot(snapshot, core, uiState, notes);
    }
  },
  onError: (err, context) => {
    if (context !== 'camera_start') {
      notes.lastErrorNote = err?.message || err?.name || String(err);
    }
  },
});

const blindTestModal = createBlindTestModal({
  core,
  sessionLogger,
  onCaptureCleanBaseline: async () => {
    const prevHidden = uiState.guidanceHidden;
    uiState.guidanceHidden = true;
    ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
    try {
      return await core.capture();
    } finally {
      uiState.guidanceHidden = prevHidden;
      ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
    }
  },
});

function resizeCanvas() {
  const rect = el.viewportFrame.getBoundingClientRect();
  renderer.resize(rect.width, rect.height, window.devicePixelRatio || 1);
}

async function refreshCameraDevices() {
  try {
    availableDevices = await core.listCameraDevices();
  } catch {
    availableDevices = [];
  }
  el.sourceBtn.hidden = availableDevices.length <= 2;
}

// Đăng ký/dọn listener 'devicechange' để danh sách camera (USB-C Action Cam, …)
// tự cập nhật khi cắm/rút thiết bị trong lúc app đang mở.
let deviceChangeListener = null;

function subscribeDeviceChanges() {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.addEventListener !== 'function') {
    return; // Môi trường không hỗ trợ mediaDevices / devicechange: bỏ qua an toàn.
  }
  if (deviceChangeListener) return; // Đã đăng ký, tránh listener trùng lặp.
  deviceChangeListener = async () => {
    await refreshCameraDevices();
  };
  navigator.mediaDevices.addEventListener('devicechange', deviceChangeListener);
}

function unsubscribeDeviceChanges() {
  if (
    deviceChangeListener &&
    navigator.mediaDevices &&
    typeof navigator.mediaDevices.removeEventListener === 'function'
  ) {
    navigator.mediaDevices.removeEventListener('devicechange', deviceChangeListener);
    deviceChangeListener = null;
  }
}

window.addEventListener('beforeunload', unsubscribeDeviceChanges);

function renderRatioButtons(activeRatioId) {
  const config = core.getConfig();
  if (!config) return;
  ui.renderRatioButtons(config.aspectRatios, activeRatioId, (ratioId) => {
    core.setAspectRatio(ratioId);
    resizeCanvas();
    renderRatioButtons(ratioId);
  });
}

// ---------- Wire Controls ----------
el.modeBtn.addEventListener('click', () => {
  const modes = core.getAvailableModes();
  if (!modes.length) return;
  const current = core.getSnapshot().state.mode;
  const idx = modes.findIndex((m) => m.id === current);
  core.setMode(modes[(idx + 1) % modes.length].id);
});

el.gridBtn.addEventListener('click', () => {
  uiState.showGrid = !uiState.showGrid;
  ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
});

el.guidanceToggleBtn.addEventListener('click', () => {
  uiState.guidanceHidden = !uiState.guidanceHidden;
  ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
});

el.backlightBtn.addEventListener('click', () => {
  const current = core.getSnapshot().state.acceptBacklight;
  core.setAcceptBacklight(!current);
});

el.debugBtn.addEventListener('click', () => {
  uiState.showDebug = !uiState.showDebug;
  ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
});

el.blindTestBtn.addEventListener('click', () => {
  blindTestModal.open();
});

el.poseToggleBtn.addEventListener('click', () => {
  const current = core.getSnapshot().state.poseEnabled;
  core.setPoseEnabled(!current);
});

el.posePrevBtn.addEventListener('click', () => core.cyclePose(-1));
el.poseNextBtn.addEventListener('click', () => core.cyclePose(1));

el.camPoseModeBtn.addEventListener('click', () => {
  const current = core.getSnapshot().state.cameraPoseMode;
  core.setCameraPoseMode(current === 'front_tripod' ? 'front_handheld' : 'front_tripod');
});

ui.attachSwipeHandler((step) => {
  const snap = core.getSnapshot();
  if (snap.state.mode === 'portrait' && snap.state.poseEnabled) {
    core.cyclePose(step);
  }
});

el.zoomBtn.addEventListener('click', async () => {
  if (!core.getConfig()) return;
  try {
    await core.cycleZoom();
  } catch (err) {
    notes.lastErrorNote = err?.message || err?.name;
    ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
  }
});

el.flipBtn.addEventListener('click', async () => {
  if (!core.getConfig()) return;
  el.flipBtn.disabled = true;
  notes.lastErrorNote = '';
  try {
    await core.flipCamera();
    resizeCanvas();
  } catch (err) {
    notes.lastErrorNote = `đổi cam (${err?.name || err?.message})`;
    ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
  } finally {
    el.flipBtn.disabled = false;
  }
});

el.sourceBtn.addEventListener('click', async () => {
  if (availableDevices.length <= 1) return;
  el.sourceBtn.disabled = true;
  notes.lastErrorNote = '';
  try {
    const activeId = core.getSnapshot().state.cameraState?.deviceId || null;
    const idx = availableDevices.findIndex((d) => d.deviceId === activeId);
    const next = availableDevices[(idx + 1) % availableDevices.length];
    if (next?.deviceId) {
      await core.selectCameraDevice(next.deviceId);
      resizeCanvas();
    }
  } catch (err) {
    notes.lastErrorNote = `nguồn cam (${err?.name || err?.message})`;
    ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
  } finally {
    el.sourceBtn.disabled = false;
  }
});

el.videoEl.addEventListener('loadedmetadata', () => {
  if (!core.getConfig()) return;
  core.applyViewportRatio();
  resizeCanvas();
});

el.videoEl.addEventListener('resize', () => {
  if (!el.cameraStage.hidden) {
    ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
  }
});

window.addEventListener('resize', () => {
  if (!el.cameraStage.hidden && core.getConfig()) {
    core.applyViewportRatio();
    resizeCanvas();
  }
});

el.startBtn.addEventListener('click', async () => {
  el.startBtn.disabled = true;
  notes.lastErrorNote = '';
  ui.setStatus(['Đang tải cấu hình & xin quyền...']);

  try {
    uiConfig = await loadOptionalUiConfig('/ui.config.json');
    renderer.setUiConfig(uiConfig);
    ui.setUiConfig(uiConfig);
    sessionLogger.setTargetPairs(uiConfig?.blindTest?.targetPairs);
    await core.init();
    void poseSvgStore.preloadCatalog();
  } catch (err) {
    ui.setStatus([`Lỗi cấu hình: ${err.message}`]);
    el.startBtn.disabled = false;
    return;
  }

  const config = core.getConfig();
  renderRatioButtons(config.defaultAspectRatioId);

  try {
    await core.start();
  } catch (err) {
    const sensorMsg = err?.imuPermission?.message || 'Cảm biến: chưa kiểm tra';
    ui.setStatus([`Camera: Từ chối / lỗi (${err.name || err.message})`, sensorMsg]);
    el.startBtn.disabled = false;
    return;
  }

  ui.showCameraStage();
  core.applyViewportRatio();
  resizeCanvas();
  await refreshCameraDevices();
  subscribeDeviceChanges();
  ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
});

el.captureBtn.addEventListener('click', async () => {
  if (!core.getSnapshot().state.running) return;
  el.captureBtn.disabled = true;
  notes.lastErrorNote = '';
  try {
    const result = await core.capture();
    sessionLogger.recordCapture(result, { guidanceHidden: uiState.guidanceHidden });
    const { blob, method } = result;
    const ext = blob.type.includes('png') ? 'png' : 'jpg';
    const fileName = `ai-photo-${Date.now()}.${ext}`;
    const file = new File([blob], fileName, { type: blob.type || 'image/jpeg' });

    if (navigator.canShare?.({ files: [file] }) && typeof navigator.share === 'function') {
      await navigator.share({ files: [file], title: 'AI Photography Director' });
    } else {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
    notes.lastCaptureNote = method;
  } catch (err) {
    if (err?.name !== 'AbortError') {
      notes.lastErrorNote = `chụp (${err?.message || err?.name})`;
    }
  } finally {
    ui.updateFromSnapshot(core.getSnapshot(), core, uiState, notes);
    el.captureBtn.disabled = false;
  }
});

// PWA: Đăng ký Service Worker & hiện thanh báo khi có bản mới
if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      const showUpdate = (worker) => {
        if (!worker) return;
        el.updateBanner.hidden = false;
        el.updateBanner.onclick = () => {
          worker.postMessage({ type: 'SKIP_WAITING' });
        };
      };

      if (reg.waiting) showUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nextWorker = reg.installing;
        if (!nextWorker) return;
        nextWorker.addEventListener('statechange', () => {
          if (nextWorker.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdate(nextWorker);
          }
        });
      });

      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (refreshing) return;
        refreshing = true;
        window.location.reload();
      });
    } catch {
      // Bỏ qua lỗi đăng ký SW trên môi trường không hỗ trợ
    }
  });
}
