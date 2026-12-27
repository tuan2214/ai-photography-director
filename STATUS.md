# Trạng thái dự án — AI Photography Director (Web PWA)

Cập nhật lần cuối: `2026-12-27` (Wave 3 — Máy A)  
Nhánh đang làm việc (Máy A): `feat/core-camera-and-algorithms` (PR #6 OPEN → `feat/pwa-and-capture-viec-9-10`; PR #1–#6 OPEN, `main` giữ nguyên)  
Bản deploy HTTPS (production): https://ai-photography-director.pages.dev  
Bản preview nhánh Máy A: https://feat-core-camera-and-algorit.ai-photography-director.pages.dev (Wave 2 Iter 2: https://a986cf32.ai-photography-director.pages.dev; Wave 2 Iter 1: https://3510383e.ai-photography-director.pages.dev)

## 1. Tầng 1 (Việc 1 → 10) — Đã xong

| Bước | Nội dung | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| Việc 1 | Tạo dự án Vite với JavaScript thuần, không framework | **Đã xong** | Vanilla JS ESM + Vite 6.4.6 |
| Việc 2 | Đưa lên Cloudflare Pages để có HTTPS | **Đã xong** | https://ai-photography-director.pages.dev |
| Việc 3 | Màn hình đầu có nút "Bắt đầu", xin quyền camera & cảm biến | **Đã xong** | Bổ sung cả `DeviceMotionEvent.requestPermission()` |
| Việc 4 | Hiện camera sau lên thẻ `video`, thêm `canvas` trong suốt phía trên | **Đã xong** | Bổ sung lưới/vạch chỉ dẫn trực tiếp trên `<canvas>` ở Wave 3 |
| Việc 5 | Xin độ phân giải cao nhất, hiện mức thực tế ở bảng gỡ lỗi | **Đã xong** | Đã chạy ổn trên webcam/chụp 2 người (`3136592`) |
| Việc 6 | Đọc cảm biến nghiêng (IMU), vẽ đường chân trời xanh khi thẳng | **Đã xong** | Thanh cân bằng kiểu Apple + vạch snap 1/3 + IMU-roll guard |
| Việc 7 | Vòng lặp khung hình: vẽ mỗi khung, phân tích nặng 5 lần/giây | **Đã xong** | `src/layer1/frameLoop.js` (giữ `analysisIntervalMs: 200`, `landscape` fast path `1.9–5.8 ms`) |
| Việc 8 | Tệp cấu hình, đổi tỉ lệ khung, zoom số dự phòng, lật cam sau/trước | **Đã xong** | `public/config.json` mở rộng **322/322 leaf keys** Tầng 1–4 |
| Việc 9 | PWA: manifest, service worker cache, báo "có bản mới" | **Đã xong** | Máy B đã đẩy icon PNG `192×192`, `512×512` & `sw.js v2` trên nhánh riêng |
| Việc 10 | Chụp & lưu ảnh gốc sạch overlay (cắt đúng tỉ lệ & zoom hiện tại) | **Đã xong** | `ImageCapture` + `<video>` fallback + Web Share API |

## 2. Phạm vi Máy A — Core Camera & Algorithms (`feat/core-camera-and-algorithms`)

| Khối | Tệp chính | Trạng thái | Ghi chú Wave 1 + Wave 2 + Wave 3 |
| --- | --- | --- | --- |
| SSOT Docs | `docs/SPEC_v0.4.md` | **Đã xong** | Xuất bản Markdown từ đặc tả Master v0.4 |
| Hợp đồng dữ liệu | `src/contracts/schemas.js` | **Đã xong (Wave 3)** | Schema 14.2–14.5b + validate toàn bộ **322** khóa config (gồm Wraparound hue hoàng hôn `320..56`, `sun*`, `nightSky*`, `foodSalience*`, `mixed*`, `landscapeSkipObjectDetector`, `visualImuMaxRollDiffDeg`) |
| Cấu hình trung tâm | `public/config.json` | **Đã xong (Wave 3)** | **322/322 leaf keys** đều được dùng trong `src/` (0 dư); không có ngưỡng cứng |
| Luật khởi điểm | `public/rules/video-rules.json` | **Đã xong** | 12 luật khởi điểm chờ nạp thêm từ Whisper |
| Tầng 1 Pluggable | `src/layer1/{camera,imu,frameLoop,buildFrameMeta}.js` | **Đã xong (Wave 2)** | Retry/rollback single-ISP, guard `_lifecycleGen`, `onTrackEnded`, Wake Lock, `sampleCroppedFrame` |
| Tầng 2 Nhận biết | `src/layer2/{sceneSegmenter,lighting,geometry,oneEuroFilter,foodSalience,subjects,perceptionPipeline}.js` | **Đã xong (Wave 3)** | **Wave 3:** `sceneSegmenter.js` (tối ưu scratch pool + monomorphic pass helpers `< 2.0 ms`), phân loại 3 loại trời (`day`/`sunset`/`night`), pitch gate `>= 25°`, loại nước giả trên sàn gạch trong nhà (`42% → 0%`), nhận nước phản chiếu hoàng hôn & đĩa mặt trời (`sunPointNorm`), bỏ `"Urban"` mơ hồ sang chỉ số rối cạnh dọc; `geometry.js` thêm IMU-roll guard (`imu_roll_semantic_y`); `foodSalience.js` tách nền đĩa ăn dự phòng; `subjects.js` thêm `tabletopPropCategories: ["vase"]`, `classifySceneContext` (7 bối cảnh), fast path `landscapeSkipObjectDetector: true` (`landscape_fast`), trích xuất đồ ăn miễn phí từ cache ở `general`/`portrait`; `perceptionPipeline.js` nhận `hasImu`, ưu tiên khung đĩa & xóa `clippedJoints` khi `food_with_diner_bg` |
| Tầng 3 Chấm điểm & State Lock | `src/layer3/{scorer,guidanceSelector,stateLock,evaluationEngine}.js` | **Đã xong (Wave 2)** | Sửa đứt gãy `scoreHeadroomBaseline()`, ưu tiên rung `"Giữ vững máy"`, 1 chỉ dẫn/lần, `ADJUST_FRAME → POSE_GUIDANCE → POSE_LOCKED` |
| Tầng 4 Chế độ, Dáng & Overlay 2D | `src/layer4/modes/{general,portrait,landscape,food}.js`, `src/layer4/{poseMetrics,poseGuidance,compositionOverlay}.js` | **Đã xong (Wave 3)** | `landscape.js` bỏ phạt `sky_ground_ratio` trong nhà & tắt cảnh báo ngược sáng khi `isSunsetScene`; `compositionOverlay.js` (mới) sinh chỉ dẫn trực quan `0..1` (lưới 1/3, vạch snap chân trời + chevron, vòng mặt trời 1/3, khung tiền cảnh, khung góc đĩa/người/nhóm, thanh góc `45°/90°`) |
| Đầu cắm tích hợp | `src/core/createDirectorCore.js` | **Đã xong (Wave 3)** | Forward `hasImu` & `isSunsetScene`, xuất `visualGuides` trong `buildSnapshot()` và `onRenderFrame({ visualGuides })` |
| Điểm vào mỏng | `src/main.js` | **Đã xong (Wave 3)** | Không sửa `src/style.css` (`2.50 kB` minified); vẽ live double-stroke guides trực tiếp trên `<canvas>`, ẩn `#debug-panel` mặc định với nút `#debug-btn`, thêm pill trạng thái 1 dòng trên cùng, đổi nhãn `"Urban"` → **`"Rối nhà/cột"`** + dòng `Cảnh`/`Bối cảnh`/`Food` |
| Phòng lab hiệu chuẩn Drive | `tools/perception-lab/{drive-manifest.json,run-drive-sim.mjs}` | **Đã xong (Wave 3)** | Theo dõi tăng dần thư mục Google Drive `Dữ l` (`10XVtRrOV0oX8UsZl-_xEdsy2xF5f83oe`), **chỉ hiệu chuẩn nhận dạng Tầng 2 (`perception_only_no_aesthetic_layout`)** — pre-seed 10 ảnh đã kiểm chứng; 3 agent (`drive-perception-scout`, `perception-tuner`, `perception-verifier`) + skill `drive-perception-calibration` |
| Unit Tests & Giả lập Chrome | `tests/*.test.js` (`npm test`) | **Đã xong (Wave 3)** | 10 bộ test (**93/93 pass**, 0 fail, 0 skipped), `DAG AUDIT: violations=0`, `CONFIG AUDIT: 322/322 used`, đã giả lập headless Chrome + MediaPipe thật trên 14 ảnh thực tế (BEFORE vs AFTER) |

## 3. Phạm vi Máy B — Đã đẩy nhánh `feat/ui-ux-svg-and-training` (`c881f72`, chưa merge)

| Hạng mục | Tệp phía Máy B | Trạng thái | Ghi chú quan trọng |
| --- | --- | --- | --- |
| Tầng 5 UI/UX & Double-Stroke Canvas | `src/layer5/*`, `public/ui.config.json`, `src/style.css`, `src/main.js` | **Đã đẩy nhánh Máy B** | `resolveGuidanceArrowDirection` khớp `key: 'framing'` của Máy A |
| 8 SVG dáng mẫu kiểu Huawei | `public/assets/poses/*.svg`, `public/poses.config.json` | **Đã đẩy nhánh Máy B** | Dùng `left_arm_raise_deg` (không phải `shoulder_tilt_deg`); cả 10 luật đã được Máy A hỗ trợ & test |
| Tầng 6 Blind Test & ONNX Scorer | `src/layer6/*`, `training/*` | **Cần sửa hợp đồng trước khi merge** | **Lệch chữ ký `onnxScorerAdapter.js`:** `defaultFallbackScorer({ factors, weights })` trả `total: 0` khi `EvaluationEngine` gọi `scorerFn({ perception, frameMeta, modeSpec, config, options })` — xem chi tiết trong `SESSION_HANDOVER.md` |
| Icon PWA chuẩn PNG & SW v2 | `public/icon-192.png`, `public/icon-512.png`, `manifest.webmanifest`, `index.html`, `sw.js` | **Đã đẩy nhánh Máy B** | Máy A không chạm các file này |
| Chép lời video bằng Whisper | `public/rules/video-rules.json` | **Chờ tích hợp dữ liệu** | Bổ sung luật từ 5–10 video |
| Kiểm thử thiết bị thật | Webcam laptop, iPhone Safari, Action Cam USB-C | **Cần test ghép 2 nhánh** | Kiểm chứng single-ISP flip, rút/cắm USB-C, đồ ăn, phong cảnh & chụp nhóm trước khi merge `main` |
