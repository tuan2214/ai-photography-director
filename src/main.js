// Việc 3: Màn hình đầu có nút "Bắt đầu". Bấm vào thì xin quyền camera và cảm biến nghiêng (IMU).
import './style.css';

const app = document.querySelector('#app');
app.innerHTML = `
  <main class="start-screen">
    <h1 class="title">AI Photography Director</h1>
    <button id="start-btn" class="start-btn" type="button">Bắt đầu</button>
    <div id="status" class="status" aria-live="polite"></div>
  </main>
`;

const startBtn = document.querySelector('#start-btn');
const statusEl = document.querySelector('#status');

function setStatus(lines) {
  statusEl.innerHTML = lines.map((line) => `<p>${line}</p>`).join('');
}

async function requestCameraPermission() {
  if (!navigator.mediaDevices?.getUserMedia) {
    return 'Camera: trình duyệt không hỗ trợ';
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false,
    });
    // Dừng stream ngay vì Việc 4 mới gắn vào thẻ <video>
    stream.getTracks().forEach((track) => track.stop());
    return 'Camera: Đã cấp quyền ✓';
  } catch (err) {
    return `Camera: Từ chối / lỗi (${err.name || err.message})`;
  }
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
  return 'Cảm biến nghiêng: sẵn sàng (không cần hộp thoại trên thiết bị này)';
}

startBtn.addEventListener('click', async () => {
  startBtn.disabled = true;
  setStatus(['Đang xin quyền...']);

  // Gọi xin quyền cảm biến trực tiếp trong sự kiện click (yêu cầu của Safari iOS)
  const sensorPromise = requestSensorPermission();
  const cameraPromise = requestCameraPermission();

  const [cameraMsg, sensorMsg] = await Promise.all([cameraPromise, sensorPromise]);
  setStatus([cameraMsg, sensorMsg]);
  startBtn.disabled = false;
});
