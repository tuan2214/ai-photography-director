// Việc 6: Đọc cảm biến nghiêng (IMU), in số lên bảng gỡ lỗi, vẽ đường chân trời trên canvas, xanh khi thẳng.
import './style.css';

const IDEAL_WIDTH = 4096;
const IDEAL_HEIGHT = 2160;
// Ngưỡng tạm cho Việc 6 (sẽ chuyển sang config.json ở Việc 8)
const LEVEL_ENTER_DEG = 1.2; // Khóa xanh khi nghiêng <= 1.2°
const LEVEL_EXIT_DEG = 2.2;  // Mở khóa khi nghiêng > 2.2° (hysteresis tránh nhấp nháy)
const LEVEL_FADE_START_DEG = 14; // Bắt đầu mờ dần khi nghiêng xa
const LEVEL_HIDE_DEG = 22;       // Ẩn hẳn khi nghiêng quá 22° để đỡ rối mắt
const IMU_SMOOTHING = 0.14;      // Lọc mượt êm hơn, giảm giật tay
const ANALYSIS_INTERVAL_MS = 200; // Phân tích nặng ~5 lần/giây (mát máy, tiết kiệm pin)

const app = document.querySelector('#app');
app.innerHTML = `
  <main id="start-screen" class="start-screen">
    <h1 class="title">AI Photography Director</h1>
    <button id="start-btn" class="start-btn" type="button">Bắt đầu</button>
    <div id="status" class="status" aria-live="polite"></div>
  </main>

  <section id="camera-stage" class="camera-stage" hidden>
    <video id="camera-video" class="camera-video" autoplay playsinline muted></video>
    <canvas id="overlay-canvas" class="overlay-canvas"></canvas>
    <aside id="debug-panel" class="debug-panel" aria-live="polite">Đang đọc thông số...</aside>
  </section>
`;

const startScreen = document.querySelector('#start-screen');
const startBtn = document.querySelector('#start-btn');
const statusEl = document.querySelector('#status');
const cameraStage = document.querySelector('#camera-stage');
const videoEl = document.querySelector('#camera-video');
const canvasEl = document.querySelector('#overlay-canvas');
const ctx = canvasEl.getContext('2d');
const debugPanel = document.querySelector('#debug-panel');

let activeTrack = null;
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

function resizeOverlayCanvas() {
  const rect = cameraStage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvasEl.width = Math.round(rect.width * dpr);
  canvasEl.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawHorizon();
}

function updateDebugPanel() {
  const settings = activeTrack?.getSettings ? activeTrack.getSettings() : {};
  const caps = activeTrack?.getCapabilities ? activeTrack.getCapabilities() : null;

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
    : 'IMU: chưa có dữ liệu (thử trên điện thoại)';

  debugPanel.innerHTML = [
    `<div>Yêu cầu: ${IDEAL_WIDTH} × ${IDEAL_HEIGHT} (ideal)</div>`,
    `<div>Track thực tế: <strong>${trackRes}</strong> (${fps})</div>`,
    `<div>Video element: ${videoRes}</div>`,
    `<div>Max hỗ trợ: ${maxCaps}</div>`,
    `<div>${imuLine}</div>`,
  ].join('');
}

function drawHorizon() {
  const width = canvasEl.clientWidth;
  const height = canvasEl.clientHeight;
  if (!width || !height || !hasImu) {
    ctx.clearRect(0, 0, width || 0, height || 0);
    return;
  }

  ctx.clearRect(0, 0, width, height);

  const absRoll = Math.abs(smoothRoll);
  if (absRoll >= LEVEL_HIDE_DEG) return;

  // Mờ dần mượt khi nghiêng xa để khung hình thoáng, không rối mắt
  let opacity = 1;
  if (absRoll > LEVEL_FADE_START_DEG) {
    opacity = 1 - (absRoll - LEVEL_FADE_START_DEG) / (LEVEL_HIDE_DEG - LEVEL_FADE_START_DEG);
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
    // Đạt góc & độ nghiêng: hợp nhất thành một đường liền xanh lá gọn đẹp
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
    // Chưa thẳng: 2 vạch mốc cố định mảnh hai bên + 1 thanh giữa nghiêng mượt kiểu Apple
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

function handleOrientation(event) {
  if (typeof event.gamma !== 'number' && typeof event.beta !== 'number') return;

  const rawRoll = typeof event.gamma === 'number' ? event.gamma : 0;
  const rawPitch = typeof event.beta === 'number' ? event.beta : 0;

  if (!hasImu) {
    smoothRoll = rawRoll;
    smoothPitch = rawPitch;
    hasImu = true;
  } else {
    smoothRoll = smoothRoll + (rawRoll - smoothRoll) * IMU_SMOOTHING;
    smoothPitch = smoothPitch + (rawPitch - smoothPitch) * IMU_SMOOTHING;
  }

  // Hysteresis: vào khóa ở <= 1.2°, chỉ thoát khóa khi > 2.2°
  const absRoll = Math.abs(smoothRoll);
  if (!isLevelLocked && absRoll <= LEVEL_ENTER_DEG) {
    isLevelLocked = true;
  } else if (isLevelLocked && absRoll > LEVEL_EXIT_DEG) {
    isLevelLocked = false;
  }
}

// Khối chờ phân tích nặng Tầng 2 (chạy tối đa ~5 lần/giây để mát máy)
function runHeavyAnalysis() {
  const t0 = performance.now();
  // Tầng 2 (ánh sáng, bố cục, MediaPipe...) sẽ cắm vào đây sau.
  analysisCount += 1;
  lastAnalysisMs = performance.now() - t0;
}

function frameLoop(now) {
  if (!cameraStage.hidden) {
    drawHorizon();

    renderFrameCount += 1;
    if (lastFpsTime === 0) lastFpsTime = now;
    if (now - lastFpsTime >= 1000) {
      measuredRenderFps = Math.round((renderFrameCount * 1000) / (now - lastFpsTime));
      renderFrameCount = 0;
      lastFpsTime = now;
      updateDebugPanel();
    }

    if (now - lastAnalysisTime >= ANALYSIS_INTERVAL_MS) {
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

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Trình duyệt không hỗ trợ camera');
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: {
      facingMode: 'environment',
      width: { ideal: IDEAL_WIDTH },
      height: { ideal: IDEAL_HEIGHT },
    },
    audio: false,
  });
  activeTrack = stream.getVideoTracks()[0] || null;
  videoEl.srcObject = stream;
  await videoEl.play();
}

videoEl.addEventListener('loadedmetadata', updateDebugPanel);
videoEl.addEventListener('resize', updateDebugPanel);

startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  setStatus(['Đang xin quyền...']);

  // Gọi xin quyền cảm biến trực tiếp trong sự kiện click (yêu cầu của Safari iOS)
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
  resizeOverlayCanvas();
  startImuListener();
  startFrameLoop();
  updateDebugPanel();
});

window.addEventListener('resize', () => {
  if (!cameraStage.hidden) {
    resizeOverlayCanvas();
    updateDebugPanel();
  }
});
