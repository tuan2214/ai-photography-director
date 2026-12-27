// Machine A core entry: keeps existing minimal Layer 1 UI/CSS and Apple-style horizon level,
// wired cleanly through `createDirectorCore()` so Machine B can plug in Layers 5 & 6.
import './style.css';
import { createDirectorCore } from './core/createDirectorCore.js';

const app = document.querySelector('#app');
app.innerHTML = `
  <main id="start-screen" class="start-screen">
    <h1 class="title">AI Photography Director</h1>
    <button id="start-btn" class="start-btn" type="button">Bắt đầu</button>
    <div id="status" class="status" aria-live="polite"></div>
  </main>

  <section id="camera-stage" class="camera-stage" hidden>
    <div id="viewport-frame" class="viewport-frame">
      <video id="camera-video" class="camera-video" autoplay playsinline muted></video>
      <canvas id="overlay-canvas" class="overlay-canvas"></canvas>
    </div>

    <aside id="debug-panel" class="debug-panel" aria-live="polite">Đang đọc thông số...</aside>

    <button id="update-banner" class="update-banner" type="button" hidden>
      Có bản mới, bấm để tải
    </button>

    <div style="position:absolute;right:max(14px,env(safe-area-inset-right));bottom:max(88px,calc(env(safe-area-inset-bottom) + 74px));display:flex;gap:6px;z-index:5;">
      <button id="mode-btn" class="control-btn" type="button">Chung</button>
      <button id="pose-btn" class="control-btn" type="button" hidden>Dáng</button>
    </div>

    <div class="controls-bar">
      <div id="ratio-group" class="ratio-group" role="group" aria-label="Tỉ lệ khung hình"></div>
      <button id="capture-btn" class="capture-btn" type="button" aria-label="Chụp ảnh"></button>
      <div class="action-group">
        <button id="zoom-btn" class="control-btn" type="button">1×</button>
        <button id="flip-btn" class="control-btn" type="button">Lật cam</button>
      </div>
    </div>
  </section>
`;

const startScreen = document.querySelector('#start-screen');
const startBtn = document.querySelector('#start-btn');
const statusEl = document.querySelector('#status');
const cameraStage = document.querySelector('#camera-stage');
const viewportFrame = document.querySelector('#viewport-frame');
const videoEl = document.querySelector('#camera-video');
const canvasEl = document.querySelector('#overlay-canvas');
const ctx = canvasEl.getContext('2d');
const debugPanel = document.querySelector('#debug-panel');
const ratioGroup = document.querySelector('#ratio-group');
const captureBtn = document.querySelector('#capture-btn');
const updateBanner = document.querySelector('#update-banner');
const modeBtn = document.querySelector('#mode-btn');
const poseBtn = document.querySelector('#pose-btn');
const zoomBtn = document.querySelector('#zoom-btn');
const flipBtn = document.querySelector('#flip-btn');

let lastCaptureNote = '';
let lastErrorNote = '';

function setStatus(lines) {
  statusEl.innerHTML = lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('');
}

function resizeOverlayCanvas() {
  const rect = viewportFrame.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvasEl.width = Math.round(rect.width * dpr);
  canvasEl.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawHorizon(imuState) {
  const config = core.getConfig();
  const width = canvasEl.clientWidth;
  const height = canvasEl.clientHeight;
  if (!width || !height || !imuState?.hasImu || !config) {
    ctx.clearRect(0, 0, width || 0, height || 0);
    return;
  }

  ctx.clearRect(0, 0, width, height);

  const { fadeStartDeg, hideDeg } = config.horizon;
  const smoothRoll = imuState.smoothRollDeg;
  const absRoll = Math.abs(smoothRoll);
  if (absRoll >= hideDeg) return;

  let opacity = 1;
  if (absRoll > fadeStartDeg) {
    opacity = 1 - (absRoll - fadeStartDeg) / (hideDeg - fadeStartDeg);
  }

  const cx = width / 2;
  const cy = height / 2;
  const baseUnit = Math.min(width, height);
  const centerHalf = baseUnit * 0.12;
  const tickGap = baseUnit * 0.16;
  const tickLen = baseUnit * 0.055;

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.lineCap = 'round';

  if (imuState.isLevelLocked) {
    const totalHalf = tickGap + tickLen;
    ctx.shadowColor = 'rgba(34, 197, 94, 0.55)';
    ctx.shadowBlur = 8;
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx - totalHalf, cy);
    ctx.lineTo(cx + totalHalf, cy);
    ctx.stroke();
  } else {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - tickGap - tickLen, cy);
    ctx.lineTo(cx - tickGap, cy);
    ctx.moveTo(cx + tickGap, cy);
    ctx.lineTo(cx + tickGap + tickLen, cy);
    ctx.stroke();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((-smoothRoll * Math.PI) / 180);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-centerHalf, 0);
    ctx.lineTo(centerHalf, 0);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

function renderRatioButtons(activeRatioId) {
  const config = core.getConfig();
  if (!config) return;
  ratioGroup.innerHTML = '';
  for (const item of config.aspectRatios) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `control-btn ratio-btn${item.id === activeRatioId ? ' is-active' : ''}`;
    btn.textContent = item.label;
    btn.addEventListener('click', () => {
      core.setAspectRatio(item.id);
      resizeOverlayCanvas();
      renderRatioButtons(item.id);
    });
    ratioGroup.appendChild(btn);
  }
}

function updateZoomButton(zoomFactor) {
  zoomBtn.textContent = `${zoomFactor || 1}×`;
}

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtOptDeg(value) {
  return Number.isFinite(value) ? `${value.toFixed(0)}°` : '—';
}

function updateDebugPanel(snapshot) {
  if (!snapshot) return;
  const config = core.getConfig();
  const { perception, evaluation, poseFeedback, poseMetrics, metrics, state } = snapshot;
  const cam = state.cameraState;
  const imu = state.imuState;

  if (cam) {
    updateZoomButton(cam.zoomFactor);
  }
  const modes = core.getAvailableModes();
  const currentModeObj = modes.find((m) => m.id === state.mode);
  modeBtn.textContent = currentModeObj ? currentModeObj.label : state.mode;
  poseBtn.hidden = state.mode !== 'portrait';
  poseBtn.classList.toggle('is-active', Boolean(state.poseEnabled));
  poseBtn.textContent = state.poseEnabled ? 'Dáng: Bật' : 'Dáng: Tắt';

  const videoRes =
    cam?.videoWidth && cam?.videoHeight ? `${cam.videoWidth} × ${cam.videoHeight}` : '—';
  const fps = cam?.trackFps ? `${Math.round(cam.trackFps)} fps` : '—';
  const maxCaps =
    cam?.capsMaxWidth && cam?.capsMaxHeight
      ? `${cam.capsMaxWidth} × ${cam.capsMaxHeight}`
      : 'N/A';

  const imuLine = imu?.hasImu
    ? `IMU Roll: <strong>${imu.smoothRollDeg.toFixed(1)}°</strong> ${imu.isLevelLocked ? '(Đạt ✓)' : '(Nghiêng)'} | Pitch: ${imu.pitchDeg.toFixed(1)}° (${imu.cameraAngleGroup}) | Shake: ${imu.shakeScore.toFixed(2)}`
    : 'IMU: chưa có dữ liệu';

  const targetHz = config ? Math.round(1000 / config.loop.analysisIntervalMs) : 5;
  const perfLine = `Vẽ: <strong>${metrics.renderFps} FPS</strong> | Phân tích: ${metrics.lastAnalysisMs.toFixed(1)} ms (${targetHz} Hz, #${metrics.analysisCount})`;

  const lines = [
    `<div>Cam: <strong>${escapeHtml(cam?.cameraFacing ?? '—')}</strong> | mirrorX: ${cam?.isMirrored ?? false} | resetSeq: #${cam?.cameraResetSeq ?? 0}</div>`,
    `<div>Tỉ lệ: <strong>${escapeHtml(cam?.aspectRatio ?? '—')}</strong> | Zoom: ${cam?.zoomFactor ?? 1}× (${escapeHtml(cam?.zoomMode ?? 'css')})</div>`,
    `<div>Res: <strong>${videoRes}</strong> (${fps}) | Max: ${maxCaps}</div>`,
    `<div>${imuLine}</div>`,
    `<div>${perfLine}</div>`,
  ];

  if (perception) {
    const l = perception.lighting;
    const g = perception.geometry;
    const s = perception.subjects;
    const diag = state.subjectDiagnostics;
    const crowdTag = diag?.isCrowd ? ' (đông người)' : '';
    const rawDetail = diag
      ? ` (Det:${diag.rawDetCount ?? 0}/F:${diag.rawFaceCount ?? 0}/Bg:${diag.backgroundCount ?? 0})`
      : '';
    const groupClipTag =
      state.mode === 'portrait' && diag?.groupEdgeClipped ? ' | GroupClip: YES' : '';
    lines.push(
      `<div>Luma: <strong>${l.frameMeanLuma.toFixed(0)}</strong> | Over: ${l.overexposedPct.toFixed(1)}% | Backlit: ${l.backlitDiff.toFixed(0)} | FaceBlown: ${l.isFaceBlownOut}</div>`
    );
    lines.push(
      `<div>Horizon: <strong>${g.horizonDeg.toFixed(1)}°</strong> (${escapeHtml(g.horizonSource)}) | Steady: ${g.isSteady} (${Math.round(g.steadyDurationMs ?? 0)}ms)</div>`
    );
    lines.push(
      `<div>Person: <strong>${s.personCount}</strong>${crowdTag}${rawDetail} | ${escapeHtml(s.frameScale ?? '—')}/${escapeHtml(s.postureBase ?? '—')} | Vis: ${s.avgVisibility.toFixed(2)} | MP: ${escapeHtml(state.subjectDetectorStatus)}${groupClipTag}</div>`
    );
  } else {
    lines.push(`<div>MP: ${escapeHtml(state.subjectDetectorStatus)}</div>`);
  }

  if (state.mode === 'landscape' && state.sceneDiagnostics) {
    const sd = state.sceneDiagnostics;
    lines.push(
      `<div>Scene: Sky ${Math.round((sd.skyRatio ?? 0) * 100)}% / Water ${Math.round((sd.waterRatio ?? 0) * 100)}% / Urban ${(sd.urbanClutterScore ?? 0).toFixed(2)}</div>`
    );
  }

  if (state.mode === 'food' && state.subjectDiagnostics) {
    lines.push(`<div>Food: <strong>${state.subjectDiagnostics.foodCount ?? 0}</strong></div>`);
  }

  if (poseMetrics) {
    const q = poseMetrics.postureQuality;
    lines.push(
      `<div>PoseMetrics: Score <strong>${q.naturalPoseScore.toFixed(2)}</strong> | Yaw ${fmtOptDeg(poseMetrics.shoulderYawDeg)} | Tilt ${fmtOptDeg(poseMetrics.headTiltDeg)} | Lean ${fmtOptDeg(poseMetrics.torsoLeanDeg)} | Elb ${fmtOptDeg(poseMetrics.leftElbowAngleDeg)}/${fmtOptDeg(poseMetrics.rightElbowAngleDeg)} | Stiff:${q.isStiffFrontOn}</div>`
    );
  }

  if (evaluation) {
    const guidance = evaluation.activeGuidance ? escapeHtml(evaluation.activeGuidance.message) : '—';
    lines.push(
      `<div>Mode: <strong>${escapeHtml(evaluation.mode)}</strong> | ${escapeHtml(evaluation.phase)} | Score: ${evaluation.scores.total.toFixed(2)} | ${guidance}</div>`
    );
  }

  if (poseFeedback) {
    lines.push(
      `<div>Pose: fallback=${poseFeedback.fallbackStatic} | active=${escapeHtml(poseFeedback.activeSegmentId ?? '—')} | locked=[${escapeHtml(poseFeedback.lockedSegmentIds.join(','))}]</div>`
    );
  }

  if (lastCaptureNote) {
    lines.push(`<div>Đã chụp: <strong>${escapeHtml(lastCaptureNote)}</strong></div>`);
  }
  if (lastErrorNote) {
    lines.push(`<div>Lỗi: ${escapeHtml(lastErrorNote)}</div>`);
  }

  debugPanel.innerHTML = lines.join('');
}

const core = createDirectorCore({
  videoEl,
  viewportFrameEl: viewportFrame,
  onRenderFrame: ({ imuState }) => {
    if (!cameraStage.hidden) {
      drawHorizon(imuState);
    }
  },
  onUpdate: (snapshot) => {
    if (!cameraStage.hidden) {
      updateDebugPanel(snapshot);
    }
  },
  onError: (err, context) => {
    if (context !== 'camera_start') {
      lastErrorNote = err.message || err.name;
    }
  },
});

modeBtn.addEventListener('click', () => {
  const modes = core.getAvailableModes();
  if (!modes.length) return;
  const current = core.getSnapshot().state.mode;
  const idx = modes.findIndex((m) => m.id === current);
  const next = modes[(idx + 1) % modes.length];
  core.setMode(next.id);
});

poseBtn.addEventListener('click', () => {
  const current = core.getSnapshot().state.poseEnabled;
  core.setPoseEnabled(!current);
});

zoomBtn.addEventListener('click', async () => {
  if (!core.getConfig()) return;
  try {
    await core.cycleZoom();
  } catch (err) {
    lastErrorNote = err.message || err.name;
    updateDebugPanel(core.getSnapshot());
  }
});

flipBtn.addEventListener('click', async () => {
  if (!core.getConfig()) return;
  flipBtn.disabled = true;
  lastErrorNote = '';
  try {
    await core.flipCamera();
    resizeOverlayCanvas();
  } catch (err) {
    lastErrorNote = `đổi cam (${err.name || err.message})`;
    updateDebugPanel(core.getSnapshot());
  } finally {
    flipBtn.disabled = false;
  }
});

videoEl.addEventListener('loadedmetadata', () => {
  if (!core.getConfig()) return;
  core.applyViewportRatio();
  resizeOverlayCanvas();
});

videoEl.addEventListener('resize', () => {
  if (!cameraStage.hidden) {
    updateDebugPanel(core.getSnapshot());
  }
});

startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  lastErrorNote = '';
  setStatus(['Đang tải cấu hình & xin quyền...']);

  try {
    await core.init();
  } catch (err) {
    setStatus([`Lỗi cấu hình: ${err.message}`]);
    startBtn.disabled = false;
    return;
  }

  const config = core.getConfig();
  renderRatioButtons(config.defaultAspectRatioId);
  updateZoomButton(config.camera.zoomLevels[0]);

  try {
    await core.start();
  } catch (err) {
    const sensorMsg = err?.imuPermission?.message || 'Cảm biến: chưa kiểm tra';
    setStatus([`Camera: Từ chối / lỗi (${err.name || err.message})`, sensorMsg]);
    startBtn.disabled = false;
    return;
  }

  startScreen.hidden = true;
  cameraStage.hidden = false;
  core.applyViewportRatio();
  resizeOverlayCanvas();
  updateDebugPanel(core.getSnapshot());
});

window.addEventListener('resize', () => {
  if (!cameraStage.hidden && core.getConfig()) {
    core.applyViewportRatio();
    resizeOverlayCanvas();
  }
});

captureBtn.addEventListener('click', async () => {
  if (!core.getSnapshot().state.running) return;
  captureBtn.disabled = true;
  lastErrorNote = '';
  try {
    const result = await core.capture();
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
    lastCaptureNote = method;
  } catch (err) {
    if (err?.name !== 'AbortError') {
      lastErrorNote = `chụp (${err?.message || err?.name})`;
    }
  } finally {
    updateDebugPanel(core.getSnapshot());
    captureBtn.disabled = false;
  }
});

// PWA: Đăng ký Service Worker & hiện thanh báo khi có bản mới
if ('serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('/sw.js');
      const showUpdate = (worker) => {
        if (!worker) return;
        updateBanner.hidden = false;
        updateBanner.onclick = () => {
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
