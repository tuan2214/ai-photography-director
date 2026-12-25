# Trạng thái dự án — AI Photography Director (Web PWA)

Cập nhật lần cuối: `2026-12-25`  
Nhánh đang làm việc (Máy A): `feat/core-camera-and-algorithms` (PR mục tiêu: `feat/pwa-and-capture-viec-9-10`)  
Bản deploy HTTPS (production): https://ai-photography-director.pages.dev  
Bản preview nhánh Máy A: https://feat-core-camera-and-algorit.ai-photography-director.pages.dev (immutable: https://f804b206.ai-photography-director.pages.dev)

## 1. Tầng 1 (Việc 1 → 10) — Đã xong

| Bước | Nội dung | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| Việc 1 | Tạo dự án Vite với JavaScript thuần, không framework | **Đã xong** | Vanilla JS ESM + Vite 6.4.6 |
| Việc 2 | Đưa lên Cloudflare Pages để có HTTPS | **Đã xong** | https://ai-photography-director.pages.dev |
| Việc 3 | Màn hình đầu có nút "Bắt đầu", xin quyền camera & cảm biến | **Đã xong** | Bổ sung cả `DeviceMotionEvent.requestPermission()` |
| Việc 4 | Hiện camera sau lên thẻ `video`, thêm `canvas` trong suốt phía trên | **Đã xong** | Chờ test thực tế trên iPhone |
| Việc 5 | Xin độ phân giải cao nhất, hiện mức thực tế ở bảng gỡ lỗi | **Đã xong** | Chờ test thực tế trên iPhone |
| Việc 6 | Đọc cảm biến nghiêng (IMU), vẽ đường chân trời xanh khi thẳng | **Đã xong** | Thanh cân bằng kiểu Apple + hysteresis `1.2°/2.2°` |
| Việc 7 | Vòng lặp khung hình: vẽ mỗi khung, phân tích nặng 5 lần/giây | **Đã xong** | `src/layer1/frameLoop.js` (`analysisIntervalMs: 200`) |
| Việc 8 | Tệp cấu hình, đổi tỉ lệ khung, zoom số dự phòng, lật cam sau/trước | **Đã xong** | `public/config.json` mở rộng đủ Tầng 1–4 |
| Việc 9 | PWA: manifest, service worker cache, báo "có bản mới" | **Đã xong** | Chờ Máy B thêm icon PNG `192×192`, `512×512` |
| Việc 10 | Chụp & lưu ảnh gốc sạch overlay (cắt đúng tỉ lệ & zoom hiện tại) | **Đã xong** | `ImageCapture` + `<video>` fallback + Web Share API |

## 2. Phạm vi Máy A — Core Camera & Algorithms (`feat/core-camera-and-algorithms`)

| Khối | Tệp chính | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| SSOT Docs | `docs/SPEC_v0.4.md` | **Đã xong** | Xuất bản Markdown từ đặc tả Master v0.4 |
| Hợp đồng dữ liệu | `src/contracts/schemas.js` | **Đã xong** | Validator Schema 14.2–14.5b + `config` + `video-rules` |
| Cấu hình trung tâm | `public/config.json` | **Đã xong** | Toàn bộ ngưỡng Tầng 1–4 (không viết cứng trong code) |
| Luật khởi điểm | `public/rules/video-rules.json` | **Đã xong** | 12 luật khởi điểm chờ Máy B nạp thêm từ Whisper |
| Tầng 1 Pluggable | `src/layer1/{camera,imu,frameLoop,buildFrameMeta}.js` | **Đã xong** | Hỗ trợ camera ngoài USB-C (`deviceId`), Wake Lock, `sampleCroppedFrame` |
| Tầng 2 Nhận biết | `src/layer2/{lighting,geometry,oneEuroFilter,subjects,perceptionPipeline}.js` | **Đã xong** | Staggered 1-shot (`ObjectDetector` INT8 + `blaze_face_full_range` + `pose_landmarker_lite`), lọc nền xa, khóa đám đông, 1-Euro Filter, `subjectMaxDim: 320` |
| Tầng 3 Chấm điểm & State Lock | `src/layer3/{scorer,guidanceSelector,stateLock,evaluationEngine}.js` | **Đã xong** | Ưu tiên rung `"Giữ vững máy"`, 1 chỉ dẫn/lần, `ADJUST_FRAME → POSE_GUIDANCE → POSE_LOCKED` |
| Tầng 4 Chế độ & Dáng 2D | `src/layer4/modes/{general,portrait,landscape,food}.js`, `src/layer4/{poseMetrics,poseGuidance}.js` | **Đã xong** | 4 chế độ (`scoreHeadroom` mượt) + 16 luật sinh trắc, `naturalPoseScore`, hysteresis khóa từng đoạn |
| Đầu cắm tích hợp | `src/core/createDirectorCore.js` | **Đã xong** | Facade duy nhất cho Máy B (thêm `poseMetrics` & `state.subjectDiagnostics`) |
| Điểm vào mỏng | `src/main.js` | **Đã xong** | Giữ UI Tầng 1 + thanh cân bằng Apple + nút đổi Mode/Dáng & debug `Det/F/Bg` + `PoseMetrics` |
| Unit Tests | `tests/*.test.js` (`npm test`) | **Đã xong** | 9 bộ test (60/60 pass) dùng sẵn `node --test` (0 dependency ngoài) |

## 3. Phạm vi Máy B — Đang chờ thực hiện

| Hạng mục | Tệp dự kiến | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| Tầng 5 UI/UX & Double-Stroke Canvas | `src/layer5/*`, `src/style.css` | **Chờ Máy B** | Gắn vào `createDirectorCore()` |
| 8 SVG dáng mẫu kiểu Huawei | `public/assets/poses/*.svg`, `public/poses.config.json` | **Chờ Máy B** | Theo Mục 14.5a & 14.6 |
| Tầng 6 Blind Test & Session Logger | `src/layer6/*` | **Chờ Máy B** | Dùng `core.capture()` & hook `scorerFn` cho ONNX |
| Icon PWA chuẩn PNG | `public/icon-192.png`, `public/icon-512.png` | **Chờ Máy B** | Cập nhật `manifest.webmanifest` & `index.html` |
| Chép lời video bằng Whisper | `public/rules/video-rules.json` | **Chờ Máy B** | Chép 5–10 video (ưu tiên nhánh Người) |
| Kiểm thử thiết bị thật | Webcam laptop, iPhone Safari, Action Cam USB-C | **Chờ Máy B** | Xác nhận trước khi merge vào `main` |
