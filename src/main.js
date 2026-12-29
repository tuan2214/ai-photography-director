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

    <div id="status-pill" aria-live="polite" style="position:absolute;top:max(10px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:6px;max-width:calc(100vw - 28px);padding:5px 12px;border-radius:999px;background:rgba(0,0,0,0.52);border:1px solid rgba(255,255,255,0.2);color:#fff;font-size:0.78rem;font-weight:600;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;z-index:6;backdrop-filter:blur(6px);">
      <span id="status-dot" style="width:7px;height:7px;border-radius:50%;flex-shrink:0;background:rgba(255,255,255,0.55);"></span>
      <span id="status-text" style="overflow:hidden;text-overflow:ellipsis;">Sẵn sàng căn khung</span>
    </div>

    <aside id="debug-panel" class="debug-panel" aria-live="polite" hidden style="top:max(48px,calc(env(safe-area-inset-top) + 38px));max-width:min(360px,calc(100vw - 24px));z-index:5;">Đang đọc thông số...</aside>

    <button id="update-banner" class="update-banner" type="button" hidden style="z-index:7;">
      Có bản mới, bấm để tải
    </button>

    <div style="position:absolute;right:max(14px,env(safe-area-inset-right));bottom:max(88px,calc(env(safe-area-inset-bottom) + 74px));display:flex;gap:6px;z-index:5;">
      <button id="debug-btn" class="control-btn" type="button">Debug</button>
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
const statusDot = document.querySelector('#status-dot');
const statusText = document.querySelector('#status-text');
const debugPanel = document.querySelector('#debug-panel');
const debugBtn = document.querySelector('#debug-btn');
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

function drawDoubleStrokeLine(x1, y1, x2, y2, color, lineWidth = 1.5, dash = null) {
  ctx.save();
  if (dash) ctx.setLineDash(dash);
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.lineWidth = lineWidth + 2;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

function drawCornerBrackets(x, y, w, h, color, lineWidth = 2.2) {
  const len = Math.max(10, Math.min(26, Math.min(w, h) * 0.24));
  const corners = [
    [x, y + len, x, y, x + len, y],
    [x + w - len, y, x + w, y, x + w, y + len],
    [x, y + h - len, x, y + h, x + len, y + h],
    [x + w - len, y + h, x + w, y + h, x + w, y + h - len],
  ];
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.lineWidth = lineWidth + 2.2;
  ctx.beginPath();
  for (let i = 0; i < corners.length; i += 1) {
    const c = corners[i];
    ctx.moveTo(c[0], c[1]);
    ctx.lineTo(c[2], c[3]);
    ctx.lineTo(c[4], c[5]);
  }
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  for (let i = 0; i < corners.length; i += 1) {
    const c = corners[i];
    ctx.moveTo(c[0], c[1]);
    ctx.lineTo(c[2], c[3]);
    ctx.lineTo(c[4], c[5]);
  }
  ctx.stroke();
  ctx.restore();
}

function drawChevron(cx, cy, direction, color) {
  const hw = 9;
  const hh = 5;
  const dy = direction === 'up' ? -hh : hh;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.lineWidth = 4.4;
  ctx.beginPath();
  ctx.moveTo(cx - hw, cy - dy * 0.6);
  ctx.lineTo(cx, cy + dy);
  ctx.lineTo(cx + hw, cy - dy * 0.6);
  ctx.stroke();

  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx - hw, cy - dy * 0.6);
  ctx.lineTo(cx, cy + dy);
  ctx.lineTo(cx + hw, cy - dy * 0.6);
  ctx.stroke();
  ctx.restore();
}

function drawCompositionGuides(visualGuides, width, height) {
  if (!visualGuides) return;

  // 1. Subtle 1/3 rule-of-thirds grid
  const gx = visualGuides.grid?.thirdsX;
  const gy = visualGuides.grid?.thirdsY;
  if (Array.isArray(gx) && Array.isArray(gy)) {
    for (let i = 0; i < gx.length; i += 1) {
      const px = gx[i] * width;
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, height);
      ctx.stroke();
      ctx.restore();
    }
    for (let i = 0; i < gy.length; i += 1) {
      const py = gy[i] * height;
      ctx.save();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.16)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(width, py);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 2. Landscape / outdoor horizon snap line, live horizon, chevron, sun & foreground cue
  const hg = visualGuides.horizonGuide;
  if (hg) {
    const targetY = hg.targetYNorm * height;
    const snapColor = hg.aligned ? '#22c55e' : 'rgba(224, 242, 254, 0.78)';
    if (hg.aligned) {
      ctx.save();
      ctx.shadowColor = 'rgba(34, 197, 94, 0.55)';
      ctx.shadowBlur = 8;
      drawDoubleStrokeLine(width * 0.08, targetY, width * 0.92, targetY, snapColor, 2.2, [8, 6]);
      ctx.restore();
    } else {
      drawDoubleStrokeLine(width * 0.08, targetY, width * 0.92, targetY, snapColor, 1.5, [7, 6]);
    }

    if (Number.isFinite(hg.detectedYNorm)) {
      const detY = hg.detectedYNorm * height;
      const lineHalf = width * 0.36;
      const detColor = hg.aligned ? '#22c55e' : '#fbbf24';
      ctx.save();
      ctx.translate(width / 2, detY);
      ctx.rotate(((hg.detectedAngleDeg || 0) * Math.PI) / 180);
      drawDoubleStrokeLine(-lineHalf, 0, lineHalf, 0, detColor, 2);
      ctx.restore();

      if (hg.direction === 'up' || hg.direction === 'down') {
        const chevY = hg.direction === 'up' ? Math.max(24, detY - 16) : Math.min(height - 24, detY + 16);
        drawChevron(width / 2, chevY, hg.direction, '#fbbf24');
      }
    }
  }

  const sg = visualGuides.sunGuide;
  if (sg?.currentNorm && sg?.targetNorm) {
    const sx = sg.currentNorm.x * width;
    const sy = sg.currentNorm.y * height;
    const tx = sg.targetNorm.x * width;
    const ty = sg.targetNorm.y * height;
    const base = Math.min(width, height);
    const sunR = Math.max(10, Math.min(28, (sg.currentNorm.radiusNorm || 0.035) * base * 1.35));
    const targetR = Math.max(12, Math.min(20, base * 0.045));
    const sunColor = sg.aligned ? '#22c55e' : '#fbbf24';

    if (!sg.aligned) {
      drawDoubleStrokeLine(sx, sy, tx, ty, 'rgba(251, 191, 36, 0.72)', 1.3, [4, 5]);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(tx, ty, targetR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(tx, ty, targetR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(sx, sy, sunR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = sunColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(sx, sy, sunR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  const fg = visualGuides.foregroundCue;
  if (fg?.needsForeground) {
    const fy = (fg.zoneYStart ?? 0.6667) * height;
    const fh = Math.max(20, height * 0.94 - fy);
    drawCornerBrackets(width * 0.07, fy, width * 0.86, fh, 'rgba(251, 191, 36, 0.68)', 1.8);
  }

  // 3. Target point crosshair / dot (food center crosshair or person/group snap dot)
  if (visualGuides.targetPointNorm) {
    const tx = visualGuides.targetPointNorm.x * width;
    const ty = visualGuides.targetPointNorm.y * height;
    if (visualGuides.mode === 'food') {
      const arm = 10;
      drawDoubleStrokeLine(tx - arm, ty, tx + arm, ty, 'rgba(255, 255, 255, 0.82)', 1.4);
      drawDoubleStrokeLine(tx, ty - arm, tx, ty + arm, 'rgba(255, 255, 255, 0.82)', 1.4);
    } else {
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.beginPath();
      ctx.arc(tx, ty, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.beginPath();
      ctx.arc(tx, ty, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // 4. Subject corner brackets (food / person / group)
  const boxes = visualGuides.subjectBoxes;
  if (Array.isArray(boxes)) {
    for (let i = 0; i < boxes.length; i += 1) {
      const item = boxes[i];
      if (!item?.box) continue;
      let color = item.role === 'food' ? '#f59e0b' : '#e0f2fe';
      if (item.clipped) color = '#f87171';
      else if (item.aligned) color = '#22c55e';
      drawCornerBrackets(
        item.box.x * width,
        item.box.y * height,
        item.box.w * width,
        item.box.h * height,
        color,
        2.2
      );
    }
  }

  // 5. Compact left-edge 45° / 90° pitch gauge bar in food mode
  const pg = visualGuides.pitchGuide;
  if (pg) {
    const barX = Math.max(14, width * 0.045);
    const barTop = height * 0.3;
    const barH = height * 0.4;
    const barBot = barTop + barH;
    const pitchToY = (deg) => {
      const clamped = Math.max(0, Math.min(95, deg));
      return barBot - (clamped / 95) * barH;
    };

    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(barX, barTop);
    ctx.lineTo(barX, barBot);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(barX, barTop);
    ctx.lineTo(barX, barBot);
    ctx.stroke();

    // Ticks for 45° and 90°
    const y45 = pitchToY(45);
    const y90 = pitchToY(90);
    drawDoubleStrokeLine(barX - 5, y45, barX + 6, y45, 'rgba(255,255,255,0.85)', 1.6);
    drawDoubleStrokeLine(barX - 5, y90, barX + 6, y90, 'rgba(255,255,255,0.85)', 1.6);

    ctx.font = '600 10px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillText('90°', barX + 9, y90 + 4);
    ctx.fillText('45°', barX + 9, y45 + 4);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillText('90°', barX + 8, y90 + 3);
    ctx.fillText('45°', barX + 8, y45 + 3);

    const curY = pitchToY(pg.pitchDeg ?? 0);
    const dotColor = pg.aligned ? '#22c55e' : '#f59e0b';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.beginPath();
    ctx.arc(barX, curY, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = dotColor;
    ctx.beginPath();
    ctx.arc(barX, curY, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawAppleLevel(imuState, width, height) {
  const config = core.getConfig();
  if (!imuState?.hasImu || !config) return;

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

function drawOverlay(imuState, visualGuides) {
  const width = canvasEl.clientWidth;
  const height = canvasEl.clientHeight;
  ctx.clearRect(0, 0, width || 0, height || 0);
  if (!width || !height) return;

  drawCompositionGuides(visualGuides, width, height);
  drawAppleLevel(imuState, width, height);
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

const SKY_TYPE_LABELS = Object.freeze({
  day: 'Ngày',
  sunset: 'Hoàng hôn',
  night: 'Đêm',
  none: 'Không',
});

const SCENE_CONTEXT_LABELS = Object.freeze({
  general: 'Chung',
  landscape_outdoor: 'Phong cảnh',
  person_solo: 'Chân dung đơn',
  person_group: 'Nhóm người',
  food_only: 'Đồ ăn',
  food_with_diner_bg: 'Đồ ăn (người phía sau)',
  person_with_food: 'Người + đồ ăn',
});

function updateStatusPill(snapshot, modeLabel) {
  const ev = snapshot?.evaluation;
  if (ev?.phase === 'READY_TO_SHOOT') {
    statusDot.style.background = '#22c55e';
    statusText.textContent = 'Sẵn sàng';
    return;
  }
  const msg = ev?.activeGuidance?.message;
  statusDot.style.background = msg ? '#fbbf24' : 'rgba(255,255,255,0.55)';
  statusText.textContent = msg ? `${modeLabel} · ${msg}` : modeLabel;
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
  const modeLabel = currentModeObj ? currentModeObj.label : state.mode;
  modeBtn.textContent = modeLabel;
  poseBtn.hidden = state.mode !== 'portrait';
  poseBtn.classList.toggle('is-active', Boolean(state.poseEnabled));
  poseBtn.textContent = state.poseEnabled ? 'Dáng: Bật' : 'Dáng: Tắt';
  updateStatusPill(snapshot, modeLabel);

  if (debugPanel.hidden) return;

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

  const diag = state.subjectDiagnostics;
  if (perception) {
    const l = perception.lighting;
    const g = perception.geometry;
    const s = perception.subjects;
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
  if (state.subjectDetectorError) {
    lines.push(`<div style="color:#ffb4a2;word-break:break-word;">MP err: ${escapeHtml(state.subjectDetectorError)}</div>`);
  }

  if (state.sceneDiagnostics) {
    const sd = state.sceneDiagnostics;
    const skyLabel = SKY_TYPE_LABELS[sd.skyType] || 'Không';
    const sunTag = sd.sunPointNorm ? ' | Mặt trời ✓' : '';
    lines.push(
      `<div>Cảnh: Trời <strong>${Math.round((sd.skyRatio ?? 0) * 100)}%</strong> (${skyLabel}) | Nước ${Math.round((sd.waterRatio ?? 0) * 100)}% | Rối nhà/cột ${(sd.urbanClutterScore ?? 0).toFixed(2)}${sunTag}</div>`
    );
  }

  if (diag?.sceneContext) {
    const ctxLabel = SCENE_CONTEXT_LABELS[diag.sceneContext] || diag.sceneContext;
    lines.push(`<div>Bối cảnh: <strong>${escapeHtml(ctxLabel)}</strong></div>`);
  }

  if (state.mode === 'food' || (diag?.foodCount ?? 0) > 0) {
    const srcLabel = diag?.foodSource === 'salience' ? 'Tách nền' : diag?.foodSource === 'detector' ? 'AI' : 'Không';
    lines.push(`<div>Food: <strong>${diag?.foodCount ?? 0}</strong> (${srcLabel})</div>`);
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
  onRenderFrame: ({ imuState, visualGuides }) => {
    if (!cameraStage.hidden) {
      drawOverlay(imuState, visualGuides);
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

debugBtn.addEventListener('click', () => {
  debugPanel.hidden = !debugPanel.hidden;
  debugBtn.classList.toggle('is-active', !debugPanel.hidden);
  if (!debugPanel.hidden) {
    updateDebugPanel(core.getSnapshot());
  }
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
