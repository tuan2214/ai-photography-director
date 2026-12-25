// Việc 4: Hiện hình camera sau lên thẻ <video>, thêm <canvas> trong suốt phía trên.
import './style.css';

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
  </section>
`;

const startScreen = document.querySelector('#start-screen');
const startBtn = document.querySelector('#start-btn');
const statusEl = document.querySelector('#status');
const cameraStage = document.querySelector('#camera-stage');
const videoEl = document.querySelector('#camera-video');
const canvasEl = document.querySelector('#overlay-canvas');

function setStatus(lines) {
  statusEl.innerHTML = lines.map((line) => `<p>${line}</p>`).join('');
}

function resizeOverlayCanvas() {
  const rect = cameraStage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvasEl.width = Math.round(rect.width * dpr);
  canvasEl.height = Math.round(rect.height * dpr);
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
    video: { facingMode: 'environment' },
    audio: false,
  });
  videoEl.srcObject = stream;
  await videoEl.play();
}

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
});

window.addEventListener('resize', () => {
  if (!cameraStage.hidden) {
    resizeOverlayCanvas();
  }
});
