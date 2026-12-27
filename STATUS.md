# Trạng thái dự án — AI Photography Director (Web PWA)

Cập nhật lần cuối: `2026-12-27` (Wave 2 Iteration 2 — Máy A)  
Nhánh đang làm việc (Máy A): `feat/core-camera-and-algorithms` (PR #6 OPEN → `feat/pwa-and-capture-viec-9-10`; PR #1–#6 OPEN, `main` giữ nguyên)  
Bản deploy HTTPS (production): https://ai-photography-director.pages.dev  
Bản preview nhánh Máy A: https://feat-core-camera-and-algorit.ai-photography-director.pages.dev (immutable Iteration 2: https://a986cf32.ai-photography-director.pages.dev; Iteration 1: https://3510383e.ai-photography-director.pages.dev)

## 1. Tầng 1 (Việc 1 → 10) — Đã xong

| Bước | Nội dung | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| Việc 1 | Tạo dự án Vite với JavaScript thuần, không framework | **Đã xong** | Vanilla JS ESM + Vite 6.4.6 |
| Việc 2 | Đưa lên Cloudflare Pages để có HTTPS | **Đã xong** | https://ai-photography-director.pages.dev |
| Việc 3 | Màn hình đầu có nút "Bắt đầu", xin quyền camera & cảm biến | **Đã xong** | Bổ sung cả `DeviceMotionEvent.requestPermission()` |
| Việc 4 | Hiện camera sau lên thẻ `video`, thêm `canvas` trong suốt phía trên | **Đã xong** | Chờ kiểm chứng thực tế thêm sau Wave 2 |
| Việc 5 | Xin độ phân giải cao nhất, hiện mức thực tế ở bảng gỡ lỗi | **Đã xong** | Đã chạy ổn trên webcam/chụp 2 người (`3136592`) |
| Việc 6 | Đọc cảm biến nghiêng (IMU), vẽ đường chân trời xanh khi thẳng | **Đã xong** | Thanh cân bằng kiểu Apple + hysteresis `1.2°/2.2°` |
| Việc 7 | Vòng lặp khung hình: vẽ mỗi khung, phân tích nặng 5 lần/giây | **Đã xong** | `src/layer1/frameLoop.js` (giữ `analysisIntervalMs: 200`) |
| Việc 8 | Tệp cấu hình, đổi tỉ lệ khung, zoom số dự phòng, lật cam sau/trước | **Đã xong** | `public/config.json` mở rộng 266 leaf keys Tầng 1–4 |
| Việc 9 | PWA: manifest, service worker cache, báo "có bản mới" | **Đã xong** | Máy B đã đẩy icon PNG `192×192`, `512×512` & `sw.js v2` trên nhánh riêng |
| Việc 10 | Chụp & lưu ảnh gốc sạch overlay (cắt đúng tỉ lệ & zoom hiện tại) | **Đã xong** | `ImageCapture` + `<video>` fallback + Web Share API |

## 2. Phạm vi Máy A — Core Camera & Algorithms (`feat/core-camera-and-algorithms`)

| Khối | Tệp chính | Trạng thái | Ghi chú Wave 1 + Wave 2 (Iteration 2) |
| --- | --- | --- | --- |
| SSOT Docs | `docs/SPEC_v0.4.md` | **Đã xong** | Xuất bản Markdown từ đặc tả Master v0.4 |
| Hợp đồng dữ liệu | `src/contracts/schemas.js` | **Đã xong** | Schema 14.2–14.5b + validate toàn bộ 36 key Wave 2 (gồm `skyBarrierTopRatio` `[0, 1]`) + tùy chọn `lighting.bands.{bottomDetailRatio,skyRatio,waterRatio}` |
| Cấu hình trung tâm | `public/config.json` | **Đã xong** | 266/266 leaf keys đều được dùng trong `src/` (0 dư); thêm `sceneSegmentation.skyBarrierTopRatio: 0.15` ở Iteration 2 cùng các khóa Wave 2 (`camera.singleIspRetryDelayMs`, `sceneSegmentation.*`, `subjects.food*`/`groupEdgeClipMargin`, `modes.{food,landscape,portrait}.*`) |
| Luật khởi điểm | `public/rules/video-rules.json` | **Đã xong** | 12 luật khởi điểm chờ nạp thêm từ Whisper |
| Tầng 1 Pluggable | `src/layer1/{camera,imu,frameLoop,buildFrameMeta}.js` | **Đã xong (Wave 2 Iter 2)** | Retry/rollback phần cứng single-ISP (`NotReadableError`/`AbortError`, `singleIspRetryDelayMs: 80`), guard `_lifecycleGen !== callGen` sau `play()`/`setZoomLevel()` khi rollback, `onTrackEnded(cb)` + tự rơi về `defaultFacingMode` khi rút USB-C, Wake Lock, `sampleCroppedFrame` |
| Tầng 2 Nhận biết | `src/layer2/{sceneSegmenter,lighting,geometry,oneEuroFilter,subjects,perceptionPipeline}.js` | **Đã xong (Wave 2 Iter 2)** | `sceneSegmenter.js` JS thuần `160×90` (bắt buộc `geometryConfig`, bỏ hoàn toàn 8 fallback cứng + `0.15` đọc từ `sceneSegmentation.skyBarrierTopRatio`); `geometry.js` horizon ngữ nghĩa + loại nhiễu đô thị; `lighting.js` override `subjectBoxNorm` cho đĩa ăn giữ nguyên `backlitDiff`; `subjects.js` thêm `isConfidentPersonDetection()` lọc chặt `'person'` + `score >= minPersonDetectorConfidence` cho cả đếm cached/fresh (fix `FaceLandmarker` + xóa pose cũ), bỏ cứng `avgVisibility: 0.6` / `?? 0.6` → `0`, `food` mode không trỏ `primaryBoxNorm` vào người nền, detect/NMS/cluster đồ ăn, `groupBoxNorm`/`groupEdgeClipped`, lịch quét theo mode (`foodScanIntervalMs: 400`, `landscapePersonScanIntervalMs: 1200`); `perceptionPipeline.js` giữ `primaryBoxNorm` ở `food` mode khi `personCount === 0` + EMA `lighting.bands.{bottomDetailRatio,skyRatio,waterRatio}` + `getLastSceneDiagnostics()` |
| Tầng 3 Chấm điểm & State Lock | `src/layer3/{scorer,guidanceSelector,stateLock,evaluationEngine}.js` | **Đã xong (Wave 2)** | Sửa đứt gãy `scoreHeadroomBaseline()` tại `top === headroomMax`; ưu tiên rung `"Giữ vững máy"`, 1 chỉ dẫn/lần, `ADJUST_FRAME → POSE_GUIDANCE → POSE_LOCKED` |
| Tầng 4 Chế độ & Dáng 2D | `src/layer4/modes/{general,portrait,landscape,food}.js`, `src/layer4/{poseMetrics,poseGuidance}.js` | **Đã xong (Wave 2)** | `food.js` (`food_edge_clip`, `food_too_far`, `food_center`/`food_pitch` có hướng); `landscape.js` (`bottomDetailRatio`, chỉ dẫn `skyRatio` có hướng, cân giữa phản chiếu `waterRatio`); `portrait.js` & `general.js` thông điệp `'framing'` có hướng khớp `resolveGuidanceArrowDirection`; `portrait.js` phạt cắt mép nhóm & nhắc headroom nhóm; 16 luật dáng (gồm cả 10 luật trong `poses.config.json` của Máy B, kể cả `left_arm_raise_deg`) |
| Đầu cắm tích hợp | `src/core/createDirectorCore.js` | **Đã xong (Wave 2 Iter 2)** | Expose `state.sceneDiagnostics`, `state.subjectDiagnostics.{foodCount,foodBoxNorm,groupEdgeClipped,primaryPersonBoxNorm}`, nối `camera.onTrackEnded` → `syncCameraResetSeq()` + `emitUpdate()` (dọn ở `stop()`), gọi `perceptionPipeline?.reset()` trong `setMode()` khi đổi mode |
| Điểm vào mỏng | `src/main.js` | **Đã xong (Wave 2)** | Không sửa `src/style.css` (`2.50 kB` minified); thêm dòng debug `Scene: Sky X% / Water Y% / Urban Z` (landscape), `Food: <n>` (food), `GroupClip: YES` (portrait) |
| Unit Tests | `tests/*.test.js` (`npm test`) | **Đã xong (Wave 2 Iter 2)** | 9 bộ test (**85/85 pass**, 0 fail, 0 skipped), gồm regression test `ghost person` `0.32`, `avgVisibility === 0`, `food` không trỏ người nền, `skyBarrierTopRatio`, `geometryConfig` bắt buộc, rollback lifecycle guard, `setMode()` reset và tương thích nguyên văn 8 pose từ `public/poses.config.json` của Máy B |

## 3. Phạm vi Máy B — Đã đẩy nhánh `feat/ui-ux-svg-and-training` (`c881f72`, chưa merge)

| Hạng mục | Tệp phía Máy B | Trạng thái | Ghi chú quan trọng |
| --- | --- | --- | --- |
| Tầng 5 UI/UX & Double-Stroke Canvas | `src/layer5/*`, `public/ui.config.json`, `src/style.css`, `src/main.js` | **Đã đẩy nhánh Máy B** | `resolveGuidanceArrowDirection` khớp `key: 'framing'` của Máy A |
| 8 SVG dáng mẫu kiểu Huawei | `public/assets/poses/*.svg`, `public/poses.config.json` | **Đã đẩy nhánh Máy B** | Dùng `left_arm_raise_deg` (không phải `shoulder_tilt_deg`); cả 10 luật đã được Máy A hỗ trợ & test |
| Tầng 6 Blind Test & ONNX Scorer | `src/layer6/*`, `training/*` | **Cần sửa hợp đồng trước khi merge** | **Lệch chữ ký `onnxScorerAdapter.js`:** `defaultFallbackScorer({ factors, weights })` trả `total: 0` khi `EvaluationEngine` gọi `scorerFn({ perception, frameMeta, modeSpec, config, options })` — xem chi tiết trong `SESSION_HANDOVER.md` |
| Icon PWA chuẩn PNG & SW v2 | `public/icon-192.png`, `public/icon-512.png`, `manifest.webmanifest`, `index.html`, `sw.js` | **Đã đẩy nhánh Máy B** | Máy A không chạm các file này |
| Chép lời video bằng Whisper | `public/rules/video-rules.json` | **Chờ tích hợp dữ liệu** | Bổ sung luật từ 5–10 video |
| Kiểm thử thiết bị thật | Webcam laptop, iPhone Safari, Action Cam USB-C | **Cần test ghép 2 nhánh** | Kiểm chứng single-ISP flip, rút/cắm USB-C, đồ ăn, phong cảnh & chụp nhóm trước khi merge `main` |
