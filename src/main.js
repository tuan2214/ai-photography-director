// Việc 6: Đọc cảm biến nghiêng (IMU), in số lên bảng gỡ lỗi, vẽ đường chân trời trên canvas, xanh khi thẳng.
import './style.css';

const IDEAL_WIDTH = 4096;
const IDEAL_HEIGHT = 2160;
// Ngưỡng tạm cho Việc 6 (sẽ chuyển sang config.json ở Việc 8)
const LEVEL_TOLERANCE_DEG = 1.5;
const IMU_SMOOTHING = 0.2;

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
let imuListening = false;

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

  const isLevel = Math.abs(smoothRoll) <= LEVEL_TOLERANCE_DEG;
  const imuLine = hasImu
    ? `IMU Roll: <strong>${smoothRoll.toFixed(1)}°</strong> ${isLevel ? '(Thẳng)' : '(Nghiêng)'} | Pitch: ${smoothPitch.toFixed(1)}°`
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
  if (!width || !height) return;

  ctx.clearRect(0, 0, width, height);

  const cx = width / 2;
  const cy = height / 2;
  const halfLen = Math.min(width, height) * 0.32;
  const isLevel = hasImu && Math.abs(smoothRoll) <= LEVEL_TOLERANCE_DEG;
  const color = isLevel ? '#22c55e' : 'rgba(255, 255, 255, 0.85)';

  // Vạch mốc cố định ở giữa màn hình
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(cx - 18, cy);
  ctx.lineTo(cx - 6, cy);
  ctx.moveTo(cx + 6, cy);
  ctx.lineTo(cx + 18, cy);
  ctx.stroke();
  ctx.restore();

  // Đường chân trời xoay theo độ nghiêng (roll)
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((-smoothRoll * Math.PI) / 180);
  ctx.strokeStyle = color;
  ctx.lineWidth = isLevel ? 3.5 : 2;
  ctx.beginPath();
  ctx.moveTo(-halfLen, 0);
  ctx.lineTo(-10, 0);
  ctx.moveTo(10, 0);
  ctx.lineTo(halfLen, 0);
  ctx.stroke();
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

  drawHorizon();
  updateDebugPanel();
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
  updateDebugPanel();
});

window.addEventListener('resize', () => {
  if (!cameraStage.hidden) {
    resizeOverlayCanvas();
    updateDebugPanel();
  }
});
