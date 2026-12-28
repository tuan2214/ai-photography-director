// Việc 8: Tệp cấu hình config.json, nút chuyển tỉ lệ khung (4:3 / 16:9 / 1:1),
// zoom số có dự phòng, và nút lật camera sau/trước (tự lật gương, tăng cameraResetSeq & xóa đệm).
import './style.css';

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
const zoomBtn = document.querySelector('#zoom-btn');
const flipBtn = document.querySelector('#flip-btn');

let config = null;
let activeStream = null;
let activeTrack = null;
let facingMode = 'environment';
let mirrorX = false;
let cameraResetSeq = 0;
let activeRatioId = '4:3';
let zoomIndex = 0;
let zoomMode = 'css';

let hasImu = false;
let smoothRoll = 0;
let smoothPitch = 0;
let isLevelLocked = false;
let imuListening = false;

let rafId = null;
let renderFrameCount = 0;
let lastFpsTime = 0;
let measuredRenderFps = 0;
let lastAnalysisTime = 0;
let lastAnalysisMs = 0;
let analysisCount = 0;

function setStatus(lines) {
  statusEl.innerHTML = lines.map((line) => `<p>${line}</p>`).join('');
}

async function loadConfig() {
  const res = await fetch('/config.json');
  if (!res.ok) throw new Error(`Không tải được config.json (${res.status})`);
  config = await res.json();
  facingMode = config.camera.defaultFacingMode;
  activeRatioId = config.defaultAspectRatioId;
  renderRatioButtons();
  updateZoomButton();
}

function renderRatioButtons() {
  ratioGroup.innerHTML = '';
  for (const item of config.aspectRatios) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `control-btn ratio-btn${item.id === activeRatioId ? ' is-active' : ''}`;
    btn.textContent = item.label;
    btn.addEventListener('click', () => {
      activeRatioId = item.id;
      applyViewportRatio();
      renderRatioButtons();
      updateDebugPanel();
    });
    ratioGroup.appendChild(btn);
  }
}

function applyViewportRatio() {
  const item = config.aspectRatios.find((r) => r.id === activeRatioId) || config.aspectRatios[0];
  const stageRect = cameraStage.getBoundingClientRect();
  if (!stageRect.width || !stageRect.height) return;

  // Khi màn hình dọc, tỉ lệ 4:3 nghĩa là rộng:cao = 3:4 (item.ratio)
  const targetRatio = stageRect.height >= stageRect.width ? item.ratio : 1 / item.ratio;
  let frameW = stageRect.width;
  let frameH = frameW / targetRatio;
  if (frameH > stageRect.height) {
    frameH = stageRect.height;
    frameW = frameH * targetRatio;
  }

  viewportFrame.style.width = `${Math.round(frameW)}px`;
  viewportFrame.style.height = `${Math.round(frameH)}px`;
  resizeOverlayCanvas();
}

function updateZoomButton() {
  const level = config.camera.zoomLevels[zoomIndex] || 1;
  zoomBtn.textContent = `${level}×`;
}

async function applyZoom() {
  const level = config.camera.zoomLevels[zoomIndex] || 1;
  const caps = activeTrack?.getCapabilities ? activeTrack.getCapabilities() : null;

  if (caps?.zoom && typeof activeTrack.applyConstraints === 'function') {
    const clamped = Math.min(Math.max(level, caps.zoom.min), caps.zoom.max);
    try {
      await activeTrack.applyConstraints({ advanced: [{ zoom: clamped }] });
      zoomMode = 'native';
      applyVideoTransform(1);
      updateDebugPanel();
      return;
    } catch {
      // Dự phòng sang zoom số bằng CSS transform
    }
  }

  zoomMode = 'css';
  applyVideoTransform(level);
  updateDebugPanel();
}

function applyVideoTransform(cssScale) {
  const sx = mirrorX ? -cssScale : cssScale;
  videoEl.style.transform = `scale(${sx}, ${cssScale})`;
}

function resizeOverlayCanvas() {
  const rect = viewportFrame.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvasEl.width = Math.round(rect.width * dpr);
  canvasEl.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function updateDebugPanel() {
  const settings = activeTrack?.getSettings ? activeTrack.getSettings() : {};
  const caps = activeTrack?.getCapabilities ? activeTrack.getCapabilities() : null;
  const zoomLevel = config?.camera.zoomLevels[zoomIndex] || 1;

  const trackRes =
    settings.width && settings.height ? `${settings.width} × ${settings.height}` : '—';
  const videoRes =
    videoEl.videoWidth && videoEl.videoHeight
      ? `${videoEl.videoWidth} × ${videoEl.videoHeight}`
      : '—';
  const fps = settings.frameRate ? `${Math.round(settings.frameRate)} fps` : '—';
  const maxCaps =
    caps?.width?.max && caps?.height?.max ? `${caps.width.max} × ${caps.height.max}` : 'N/A';

  const imuLine = hasImu
    ? `IMU Roll: <strong>${smoothRoll.toFixed(1)}°</strong> ${isLevelLocked ? '(Đạt góc ✓)' : '(Chỉnh nghiêng)'} | Pitch: ${smoothPitch.toFixed(1)}°`
    : 'IMU: chưa có dữ liệu';

  const hz = config ? Math.round(1000 / config.loop.analysisIntervalMs) : 5;

  debugPanel.innerHTML = [
    `<div>Cam: <strong>${facingMode}</strong> | mirrorX: ${mirrorX} | resetSeq: #${cameraResetSeq}</div>`,
    `<div>Tỉ lệ: <strong>${activeRatioId}</strong> | Zoom: ${zoomLevel}× (${zoomMode})</div>`,
    `<div>Track: <strong>${trackRes}</strong> (${fps}) | Video: ${videoRes}</div>`,
    `<div>Max hỗ trợ: ${maxCaps}</div>`,
    `<div>${imuLine}</div>`,
    `<div>Vẽ: <strong>${measuredRenderFps} FPS</strong> | Phân tích: ${lastAnalysisMs.toFixed(1)} ms (${hz} Hz, #${analysisCount})</div>`,
  ].join('');
}

function drawHorizon() {
  const width = canvasEl.clientWidth;
  const height = canvasEl.clientHeight;
  if (!width || !height || !hasImu || !config) {
    ctx.clearRect(0, 0, width || 0, height || 0);
    return;
  }

  ctx.clearRect(0, 0, width, height);

  const { fadeStartDeg, hideDeg } = config.horizon;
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

  if (isLevelLocked) {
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

function resetSmoothingBuffers() {
  hasImu = false;
  smoothRoll = 0;
  smoothPitch = 0;
  isLevelLocked = false;
}

function handleOrientation(event) {
  if (!config || (typeof event.gamma !== 'number' && typeof event.beta !== 'number')) return;

  const { imuSmoothing, levelEnterDeg, levelExitDeg } = config.horizon;
  const rawRoll = typeof event.gamma === 'number' ? event.gamma : 0;
  const rawPitch = typeof event.beta === 'number' ? event.beta : 0;

  if (!hasImu) {
    smoothRoll = rawRoll;
    smoothPitch = rawPitch;
    hasImu = true;
  } else {
    smoothRoll = smoothRoll + (rawRoll - smoothRoll) * imuSmoothing;
    smoothPitch = smoothPitch + (rawPitch - smoothPitch) * imuSmoothing;
  }

  const absRoll = Math.abs(smoothRoll);
  if (!isLevelLocked && absRoll <= levelEnterDeg) {
    isLevelLocked = true;
  } else if (isLevelLocked && absRoll > levelExitDeg) {
    isLevelLocked = false;
  }
}

// Khối chờ phân tích nặng Tầng 2 (chạy ~5 lần/giây theo config.json để mát máy)
function runHeavyAnalysis() {
  const t0 = performance.now();
  analysisCount += 1;
  lastAnalysisMs = performance.now() - t0;
}

function frameLoop(now) {
  if (!cameraStage.hidden && config) {
    drawHorizon();

    renderFrameCount += 1;
    if (lastFpsTime === 0) lastFpsTime = now;
    if (now - lastFpsTime >= 1000) {
      measuredRenderFps = Math.round((renderFrameCount * 1000) / (now - lastFpsTime));
      renderFrameCount = 0;
      lastFpsTime = now;
      updateDebugPanel();
    }

    if (now - lastAnalysisTime >= config.loop.analysisIntervalMs) {
      lastAnalysisTime = now;
      runHeavyAnalysis();
    }
  }
  rafId = requestAnimationFrame(frameLoop);
}

function startFrameLoop() {
  if (rafId !== null) return;
  lastFpsTime = 0;
  lastAnalysisTime = 0;
  rafId = requestAnimationFrame(frameLoop);
}

function startImuListener() {
  if (imuListening || typeof DeviceOrientationEvent === 'undefined') return;
  window.addEventListener('deviceorientation', handleOrientation);
  imuListening = true;
}

async function requestSensorPermission() {
  if (typeof DeviceOrientationEvent === 'undefined') {
    return 'Cảm biến nghiêng: thiết bị không hỗ trợ';
  }
  if (typeof DeviceOrientationEvent.requestPermission === 'function') {
    try {
      const result = await DeviceOrientationEvent.requestPermission();
      return result === 'granted'
        ? 'Cảm biến nghiêng: Đã cấp quyền ✓'
        : `Cảm biến nghiêng: ${result}`;
    } catch (err) {
      return `Cảm biến nghiêng: lỗi (${err.name || err.message})`;
    }
  }
  return 'Cảm biến nghiêng: sẵn sàng';
}

function stopCurrentCamera() {
  if (activeStream) {
    activeStream.getTracks().forEach((track) => track.stop());
    activeStream = null;
    activeTrack = null;
  }
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Trình duyệt không hỗ trợ camera');
  }
  stopCurrentCamera();
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: { ideal: facingMode },
      width: { ideal: config.camera.idealWidth },
      height: { ideal: config.camera.idealHeight },
    },
    audio: false,
  });
  activeStream = stream;
  activeTrack = stream.getVideoTracks()[0] || null;
  mirrorX = facingMode === 'user';
  videoEl.srcObject = stream;
  await videoEl.play();
  await applyZoom();
}

zoomBtn.addEventListener('click', async () => {
  if (!config) return;
  zoomIndex = (zoomIndex + 1) % config.camera.zoomLevels.length;
  updateZoomButton();
  await applyZoom();
});

flipBtn.addEventListener('click', async () => {
  if (!config) return;
  flipBtn.disabled = true;
  facingMode = facingMode === 'environment' ? 'user' : 'environment';
  zoomIndex = 0;
  updateZoomButton();
  cameraResetSeq += 1;
  resetSmoothingBuffers();
  try {
    await startCamera();
    applyViewportRatio();
    updateDebugPanel();
  } catch (err) {
    debugPanel.innerHTML = `<div>Lỗi đổi cam: ${err.name || err.message}</div>`;
  } finally {
    flipBtn.disabled = false;
  }
});

videoEl.addEventListener('loadedmetadata', () => {
  applyViewportRatio();
  updateDebugPanel();
});
videoEl.addEventListener('resize', updateDebugPanel);

startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  setStatus(['Đang tải cấu hình & xin quyền...']);

  try {
    if (!config) await loadConfig();
  } catch (err) {
    setStatus([`Lỗi cấu hình: ${err.message}`]);
    startBtn.disabled = false;
    return;
  }

  const sensorPromise = requestSensorPermission();
  const cameraPromise = startCamera()
    .then(() => ({ ok: true }))
    .catch((err) => ({ ok: false, error: err }));

  const [cameraResult, sensorMsg] = await Promise.all([cameraPromise, sensorPromise]);

  if (!cameraResult.ok) {
    const err = cameraResult.error;
    setStatus([`Camera: Từ chối / lỗi (${err.name || err.message})`, sensorMsg]);
    startBtn.disabled = false;
    return;
  }

  startScreen.hidden = true;
  cameraStage.hidden = false;
  applyViewportRatio();
  startImuListener();
  startFrameLoop();
  updateDebugPanel();
});

window.addEventListener('resize', () => {
  if (!cameraStage.hidden && config) {
    applyViewportRatio();
    updateDebugPanel();
  }
});

// Việc 10: Chụp & lưu ảnh gốc không dính lớp vẽ canvas (ImageCapture / Share API iPhone)
async function captureCleanBlob() {
  if (typeof window.ImageCapture === 'function' && activeTrack) {
    try {
      const imageCapture = new window.ImageCapture(activeTrack);
      const blob = await imageCapture.takePhoto();
      if (blob && blob.size > 0) return { blob, method: 'ImageCapture' };
    } catch {
      // Dự phòng sang chụp trực tiếp từ <video> ở độ phân giải gốc
    }
  }

  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
  if (!vw || !vh) throw new Error('Video chưa sẵn sàng');

  const off = document.createElement('canvas');
  off.width = vw;
  off.height = vh;
  const offCtx = off.getContext('2d');
  if (mirrorX) {
    offCtx.translate(vw, 0);
    offCtx.scale(-1, 1);
  }
  offCtx.drawImage(videoEl, 0, 0, vw, vh);

  const jpegQuality = config?.camera?.jpegQuality ?? 0.85;
  const blob = await new Promise((resolve, reject) => {
    off.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh JPEG'))),
      'image/jpeg',
      jpegQuality
    );
  });
  return { blob, method: `video ${vw}×${vh}` };
}

captureBtn.addEventListener('click', async () => {
  if (!activeTrack) return;
  captureBtn.disabled = true;
  try {
    const { blob, method } = await captureCleanBlob();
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
    updateDebugPanel();
    debugPanel.innerHTML += `<div>Đã chụp: <strong>${method}</strong></div>`;
  } catch (err) {
    if (err?.name !== 'AbortError') {
      debugPanel.innerHTML += `<div>Lỗi chụp: ${err?.message || err?.name}</div>`;
    }
  } finally {
    captureBtn.disabled = false;
  }
});

// Việc 9: Đăng ký Service Worker & hiện thanh báo khi có bản mới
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
