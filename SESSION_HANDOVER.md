# Bàn giao phiên làm việc (SESSION_HANDOVER.md)

Cập nhật lần cuối: `2026-12-25`  
Nhánh Máy A (đang mở PR): `feat/core-camera-and-algorithms`  
Nhánh PR mục tiêu: `feat/pwa-and-capture-viec-9-10`  
Bản deploy HTTPS (production): https://ai-photography-director.pages.dev  
Bản preview nhánh Máy A: https://feat-core-camera-and-algorit.ai-photography-director.pages.dev (immutable: https://f804b206.ai-photography-director.pages.dev)  
Tài liệu mẫu thanh cân bằng kiểu Apple (2 video quay màn hình trên Google Drive): `https://drive.google.com/drive/folders/10XVtRrOV0oX8UsZl-_xEdsy2xF5f83oe`

---

## 1. Phân công 2 tài khoản / 2 máy Antigravity

| Hạng mục | Máy A (Đã xong — Core Camera & Algorithms) | Máy B (Tiếp theo — UI/UX, SVG, Training & Testing) |
| --- | --- | --- |
| **Phạm vi chính** | `docs/SPEC_v0.4.md`, `src/contracts/schemas.js`, `public/config.json`, `public/rules/video-rules.json` (khung mẫu), `src/layer1/*`–`src/layer4/*`, `src/core/createDirectorCore.js`, `src/main.js` (mỏng), `tests/*.test.js` | `src/layer5/*` (UI/UX, thanh công tắc, vẽ Double-Stroke 2D trên Canvas), `src/style.css`, 8 tệp `public/assets/poses/*.svg` + `public/poses.config.json`, `src/layer6/*` (Blind Test / Session Logger / ONNX), icon PNG PWA |
| **Quy trình dữ liệu** | Tổng hợp luật khung ban đầu (`video-rules.json`), kiểm tra JSON Schema 14.2–14.5b | Chạy Whisper cục bộ trên laptop chép 5–10 video (Mục 4.3), train/fine-tune ONNX trên Colab, test webcam/iPhone/Action Cam USB-C |
| **Quy tắc Git** | Không push thẳng `main`, không tự merge PR #1–#5; mở PR `feat/core-camera-and-algorithms` → `feat/pwa-and-capture-viec-9-10` | Pull nhánh mới về, tạo nhánh UI/assets riêng, test thiết bị thật trước khi merge (Human-in-the-loop Mục 13.1) |

---

## 2. Checklist Máy B (`feat/ui-ux-svg-and-training`)

1. **[x] Ghép lớp UI Tầng 5 & Tầng 6 vào `createDirectorCore()` trong `src/main.js`:** Đã tích hợp `poseSvgLoader.js`, `canvasRenderer.js` (lưới 1/3 + thanh cân bằng Apple + Double-Stroke 2D không chữ), `controls.js`, `sessionLogger.js`, `blindTestModal.js`.
2. **[x] Tạo 8 SVG dáng tự thân kiểu Huawei + `public/poses.config.json`:** Đạt chuẩn `viewBox="0 0 1000 1000"`, `<10KB`, không `<text>`/`<image>`, đủ 5 ID `#seg-head`, `#seg-torso`, `#seg-left-arm`, `#seg-right-arm`, `#seg-legs`.
3. **[x] Tạo icon PWA chuẩn PNG (`192×192`, `512×512`):** Đã xuất `public/icon-192.png` & `public/icon-512.png`, cập nhật `public/manifest.webmanifest`, `index.html` (`apple-touch-icon`) và `public/sw.js` (`ai-photo-director-v2`).
4. **[x] Dựng khung `training/` (Whisper + CLIP/Colab + `merge_video_rules.mjs`)** & **chờ người dùng cung cấp 5–10 video dạy chụp ảnh (ưu tiên nhánh Người) + cài `faster-whisper`/`ffmpeg`** để chép lời thật nạp vào `public/rules/video-rules.json`.
5. **[ ] Kiểm thử thực tế trên webcam laptop & iPhone Safari:** Xem hướng dẫn chạy `npm run dev` / deploy preview trước khi mở/merge PR (Human-in-the-loop Mục 13.1).

---

## 3. Hướng dẫn cắm vào đầu lõi duy nhất `createDirectorCore()`

Máy B **KHÔNG cần sửa code lõi** trong `src/layer1/`–`src/layer4/` hay `src/core/`. Chỉ cần import và gắn UI/Canvas Tầng 5 và Blind Test Tầng 6 qua `src/core/createDirectorCore.js`:

```js
import { createDirectorCore } from './core/createDirectorCore.js';

const core = createDirectorCore({
  videoEl,                          // HTMLVideoElement
  viewportFrameEl,                  // HTMLElement chứa video + canvas
  configUrl: '/config.json',        // mặc định
  posesConfigUrl: '/poses.config.json', // tùy chọn: tự bỏ qua an toàn nếu 404
  rulesUrl: '/rules/video-rules.json',  // tùy chọn: tự bỏ qua an toàn nếu 404
  onUpdate: (snapshot) => {
    // Gọi mỗi nhịp phân tích 5 Hz & khi đổi công tắc/chế độ/metrics
    // snapshot = { frameMeta, perception, evaluation, poseFeedback, poseMetrics, metrics, state }
    // state.subjectDiagnostics = { rawPersonCount, rawDetCount, rawPoseCount, rawFaceCount, backgroundCount, unmatchedFaceCount, dropoutMisses, stablePersonCount, isCrowd, lastStage }
  },
  onRenderFrame: ({ imuState, cameraState, frameMeta, perception, evaluation, poseFeedback, metrics }) => {
    // Hook 60 FPS nhẹ để vẽ thanh cân bằng Apple & Double-Stroke SVG trên Canvas Tầng 5
  },
  onError: (err, context) => {
    // context: 'camera_start' | 'analyze'
  },
  // scorerFn: (params) => ({ horizon, lighting, framing, headroom, jointCut, face, total })
  //   ^ Hook thay bộ chấm điểm toán học Tầng 3 bằng model ONNX Tầng 6
});

await core.init();   // Tải config.json (+ poses.config.json & video-rules.json nếu có)
await core.start();  // Xin quyền camera & IMU song song, bật FrameLoop, tải lười MediaPipe ở nền
```

### Danh sách hàm điều khiển & truy xuất
| Nhóm | Hàm | Mô tả |
| --- | --- | --- |
| Vòng đời | `init()`, `start({ deviceId } = {})`, `stop()` | Khởi tạo, mở camera (hoặc cam ngoài USB-C qua `deviceId`), dừng sạch tài nguyên |
| Chế độ & Tùy chọn | `setMode('general'\|'portrait'\|'landscape'\|'food')` | Đổi bộ luật thể loại |
| | `setPoseEnabled(boolean)` | Bật/tắt chế độ sửa dáng 2D |
| | `setCameraPoseMode('auto'\|'rear'\|'front_handheld'\|'front_tripod')` | Đặt chế độ ưu tiên khớp dáng (`front_handheld` tự bỏ qua tay cầm máy) |
| | `setAcceptBacklight(boolean)` | Bỏ qua phạt & cảnh báo `'backlight'` ngay lập tức kể cả giữa `guidanceHoldMs` |
| | `cyclePose(step = 1)` | Đổi qua lại các dáng tương thích mà **không làm mất `stateLock`** |
| Camera & Khung | `listCameraDevices()`, `selectCameraDevice(deviceId)`, `flipCamera()` | Chọn nguồn camera sau/trước/USB-C Action Cam; tự tăng `cameraResetSeq` & xóa đệm |
| | `setAspectRatio(ratioId)`, `applyViewportRatio()`, `cycleZoom()` | Đổi tỉ lệ (`4:3`, `16:9`, `1:1`), căn khung viewport, zoom native/CSS fallback |
| Chụp ảnh gốc | `await capture()` | Trả về `{ blob, method, frameMeta, perception, evaluation, poseFeedback, poseMetrics, metrics }` (ảnh sạch overlay, đã cắt đúng tỉ lệ & zoom hiện tại, sẵn sàng ghi log Blind Test Tầng 6) |
| Theo dõi & Đọc | `subscribe(listener)` | Trả về hàm hủy đăng ký `unsubscribe()` |
| | `getSnapshot()`, `getConfig()`, `getRules()` | Đọc trạng thái mới nhất, cấu hình & luật video |
| | `getAvailableModes()`, `getCompatiblePoses()`, `getSubjectDetectorStatus()` | Danh sách chế độ, dáng tương thích hiện tại, trạng thái MediaPipe (`'idle'\|'loading'\|'ready'\|'fallback'`) |

### Lưu ý kỹ thuật quan trọng cho Máy B
- **Kiến trúc quét người 1 phát lệch nhịp (Staggered Single-Model Budget):** Tách Stage A (`ObjectDetector` INT8 `efficientdet_lite0` chỉ lấy `'person'` + `FaceDetector` tầm xa `blaze_face_full_range`, chạy định kỳ mỗi `personScanIntervalMs: 600`), Stage B (`pose_landmarker_lite`, `numPoses: 1`), và Stage C (`FaceLandmarker`, chỉ chạy khi `mode === 'portrait'` + 1 người + mặt đủ lớn). Khung `subjectMaxDim: 320`, tách người nền xa qua `foregroundHeightRatioMin: 0.45`, ổn định đám đông `crowdCountThreshold: 3`/`crowdConfirmScans: 2`, lọc khớp bằng **1-Euro Filter**.
- **Quy ước `frameMeta.imu.pitchDeg` (Worker A1):** `0°` = ngang tầm mắt (`eye`), `+45°` = nghiêng xuống chụp đồ ăn, `+90°` = flat-lay nhìn thẳng xuống (`high`), `< 0°` = ngước lên trời (`low`).
- **Định dạng `public/poses.config.json` (Schema 14.5a):** Mảng hoặc `{ poses: [...] }`; mỗi phần tử bắt buộc có `id`, `svgFile` (đuôi `.svg`), `viewBox`, `compatible` (`cameraMode`, `frameScale`, `cameraAngleGroup`, `postureBase`), `scaleAxis` (`'shoulder_width'\|'body_height'`), `anchorNorm` (`{x, y}`), `segments` (`[{ id, priority, rule, range: [min, max] }]`). Khi chưa có file này hoặc chưa có SVG, lõi tự trả `fallbackStatic: true` an toàn.
- **Định dạng 16 `rule` hỗ trợ trong `poseGuidance.js` (từ `poseMetrics.js`):** `shoulder_yaw_deg`, `shoulder_tilt_deg`, `left_elbow_angle`, `right_elbow_angle`, `head_tilt_deg`, `left_knee_angle`, `right_knee_angle`, `torso_lean_deg`, `head_yaw_ratio`, `chin_pitch_ratio`, `left_arm_raise_deg`, `right_arm_raise_deg`, `left_wrist_height_ratio`, `right_wrist_height_ratio`, `hip_shift_ratio`, `stance_width_ratio`. Kèm `snapshot.poseMetrics.postureQuality` (`naturalPoseScore`, `isStiffFrontOn`, `subScores`, `cues`) và hysteresis khóa từng đoạn khớp (`segmentExitMarginRatio`, `segmentExitMinDeg`, `segmentUnlockFrames`).
- **Service Worker (`public/sw.js`):** Máy B khi thêm `public/poses.config.json`, `public/assets/poses/*.svg`, và icon PNG cần nâng `CACHE_NAME`, precache thêm các tài nguyên đó, và cache runtime cho WASM/model MediaPipe nếu muốn chạy offline đầy đủ.
- **Chuẩn tọa độ:** Toàn bộ tọa độ `0.0 → 1.0` ở Tầng 2–4 đã chuẩn hóa theo đúng vùng ảnh **đã cắt theo `aspectRatio`, đã zoom, và đã lật gương `mirrorX`** khi dùng cam trước.
- **Lưu ý chế độ Đồ ăn (`food.js`) khi không có người:** `primaryBoxNorm` hiện đến từ `PoseLandmarker` (nhận diện người), nên khung chỉ có món ăn sẽ tạm trả `framing = 1` an toàn cho đến khi Máy B bổ sung detector đồ ăn.
- **Lưu ý desktop không có IMU (`hasImu === false`):** Theo Schema 14.2, `buildCameraFrameMeta()` bỏ qua cờ `hasImu` và xuất `rollDeg: 0, pitchDeg: 0, shakeScore: 0` → `GeometryTracker` trả `horizonSource: 'imu'`, `horizonConfidence: 1.0`, `isSteady: true` sau 500 ms. UI Tầng 5 nên kiểm tra `snapshot.state.imuState.hasImu` để biết thiết bị có cảm biến thật hay không.
- **Tự đặt lại `cameraPoseMode` khi đổi hướng camera:** `flipCamera()` và `selectCameraDevice()` tự đặt lại `cameraPoseMode = 'auto'` khi `cameraFacing` đổi (`rear` ↔ `front`) để tránh kẹt cấu hình cũ (ví dụ `'front_tripod'` trên cam sau hoặc `'rear'` trên cam trước đang lật gương).
- **Lưu ý thiết bị di động single-ISP:** `CameraController.start()` giữ nguyên stream cũ đang chạy cho đến khi `getUserMedia()` mới thành công (commit-after-success). Cần test thực tế `flipCamera()` và rút/cắm camera USB-C trên iPhone/Android thật để kiểm tra trường hợp phần cứng báo `NotReadableError` nếu chỉ cho mở 1 luồng ISP tại một thời điểm.

---

## 4. Đồng bộ Git & Luật an toàn (Mục 13.1)

Trước khi bắt đầu trên Máy B:
```bash
git fetch origin
git checkout feat/core-camera-and-algorithms
git pull origin feat/core-camera-and-algorithms
npm install
npm test
npm run dev
```

- **CẤM** push trực tiếp vào `main`.
- **CẤM** tự động merge PR #1–#5 (tuân thủ chốt chặn con người Human-in-the-loop).
- Mỗi PR giải quyết 1 mục tiêu rõ ràng và ghi đủ 3 mục: *Thay đổi gì*, *Cách kiểm chứng*, *Rủi ro/ảnh hưởng*.
