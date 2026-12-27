# Bàn giao phiên làm việc (SESSION_HANDOVER.md)

Cập nhật lần cuối: `2026-12-27` (Wave 2 Iteration 2 — Máy A)  
Nhánh Máy A (đang mở PR #6): `feat/core-camera-and-algorithms`  
Nhánh PR mục tiêu: `feat/pwa-and-capture-viec-9-10`  
Nhánh Máy B trên GitHub (chưa merge): `feat/ui-ux-svg-and-training` (`c881f72`)  
Bản deploy HTTPS (production): https://ai-photography-director.pages.dev  
Bản preview nhánh Máy A: https://feat-core-camera-and-algorit.ai-photography-director.pages.dev (immutable Iteration 2: https://a986cf32.ai-photography-director.pages.dev; Iteration 1: https://3510383e.ai-photography-director.pages.dev)  
Tài liệu mẫu thanh cân bằng kiểu Apple (2 video quay màn hình trên Google Drive): `https://drive.google.com/drive/folders/10XVtRrOV0oX8UsZl-_xEdsy2xF5f83oe`

---

## 0. CẢNH BÁO LỆCH HỢP ĐỒNG CẦN MÁY B SỬA TRƯỚC KHI MERGE

> **QUAN TRỌNG — `src/layer6/onnxScorerAdapter.js` (trên nhánh Máy B `feat/ui-ux-svg-and-training` @ `c881f72`)**
>
> - `src/layer6/onnxScorerAdapter.js` (dòng 19–35, được gọi `fallbackScorer(params)` ở dòng 55) định nghĩa `defaultFallbackScorer({ factors = {}, weights = {} } = {})`.
> - Trong khi đó, `EvaluationEngine` của Máy A (`src/layer3/evaluationEngine.js:79-85`) gọi `scorerFn({ perception, frameMeta, modeSpec, config, options })`.
> - Nếu cắm thẳng `createOnnxScorerAdapter()` vào `createDirectorCore({ scorerFn })`, `factors` và `weights` đều là `undefined`, khiến `defaultFallbackScorer` trả về **`total: 0`** (`totalWeight === 0`) và làm hỏng hoàn toàn chấm điểm / `frameReady`!
> - **Cách khắc phục phía Máy B:** Sửa `onnxScorerAdapter.js` để `fallbackScorer` (và wrapper ONNX) nhận đúng chữ ký `{ perception, frameMeta, modeSpec, config, options }` — hoặc bọc `computeScores` từ `src/layer3/scorer.js` làm fallback — trước khi merge với `feat/core-camera-and-algorithms`.

---

## 1. Phân công 2 tài khoản / 2 máy Antigravity

| Hạng mục | Máy A (Đã xong Wave 1 + Wave 2 — Core Camera & Algorithms) | Máy B (Đã đẩy `feat/ui-ux-svg-and-training` @ `c881f72`) |
| --- | --- | --- |
| **Phạm vi chính** | `docs/SPEC_v0.4.md`, `src/contracts/schemas.js`, `public/config.json` (266 keys), `public/rules/video-rules.json`, `src/layer1/*`–`src/layer4/*`, `src/core/createDirectorCore.js`, `src/main.js` (mỏng), `tests/*.test.js` (85/85 pass) | `src/layer5/*`, `public/ui.config.json`, `src/style.css`, 8 tệp `public/assets/poses/*.svg` + `public/poses.config.json`, `src/layer6/*`, icon PNG PWA, `manifest.webmanifest`, `index.html`, `sw.js v2`, `training/*` |
| **Quy trình dữ liệu** | Phân đoạn trời/nước/đất/clutter thuần JS, detect/NMS/cluster đồ ăn, group union box, kiểm tra JSON Schema 14.2–14.5b | Chạy Whisper cục bộ chép 5–10 video (Mục 4.3), sửa hợp đồng `onnxScorerAdapter.js`, train/fine-tune ONNX trên Colab, test ghép thiết bị thật |
| **Quy tắc Git** | Không push thẳng `main`, không tự merge PR #1–#6; PR #6 `feat/core-camera-and-algorithms` → `feat/pwa-and-capture-viec-9-10` | Pull Wave 2 từ `feat/core-camera-and-algorithms`, sửa `onnxScorerAdapter.js`, test thực tế trước khi merge (Human-in-the-loop Mục 13.1) |

---

## 2. Checklist bắt buộc cho Máy B

1. **Sửa chữ ký `src/layer6/onnxScorerAdapter.js`** theo Mục 0 (nhận `{ perception, frameMeta, modeSpec, config, options }`, không dùng `{ factors, weights }`).
2. **Ghép Wave 2 của Máy A vào nhánh UI:** Pull `feat/core-camera-and-algorithms`, nối `state.sceneDiagnostics`, `state.subjectDiagnostics.{foodCount,foodBoxNorm,groupEdgeClipped,primaryPersonBoxNorm}`, kiểm chứng lại `src/main.js` cùng `src/layer5/*` và `src/layer6/*` trên webcam laptop, iPhone Safari thật và Action Cam USB-C.
3. **Icon PWA PNG (`192×192`, `512×512`):** Đã thêm trên `c881f72`; giữ đồng bộ `public/manifest.webmanifest`, `index.html` và `public/sw.js v2` khi ghép nhánh.
4. **Chép lời video bằng Whisper (Mục 4.3):** Chạy Whisper cục bộ cho 5–10 video dạy chụp ảnh (ưu tiên nhánh Người) để nạp bổ sung vào `public/rules/video-rules.json`.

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
    // Gọi mỗi nhịp phân tích 5 Hz, khi đổi công tắc/mode/metrics, hoặc khi track camera ngoài bị ngắt đột ngột
    // snapshot = { frameMeta, perception, evaluation, poseFeedback, poseMetrics, metrics, state }
    // state.subjectDiagnostics = {
    //   rawPersonCount, rawDetCount, rawPoseCount, rawFaceCount, backgroundCount,
    //   unmatchedFaceCount, dropoutMisses, stablePersonCount, isCrowd,
    //   foodCount, foodBoxNorm, groupEdgeClipped, primaryPersonBoxNorm, lastStage
    // }
    // state.sceneDiagnostics = {
    //   skyRatio, waterRatio, groundRatio, urbanClutterScore,
    //   jaggedRatio, foregroundDetailRatio, visualMethod
    // } | null
  },
  onRenderFrame: ({ imuState, cameraState, frameMeta, perception, evaluation, poseFeedback, metrics }) => {
    // Hook 60 FPS nhẹ để vẽ thanh cân bằng Apple & Double-Stroke SVG trên Canvas Tầng 5
  },
  onError: (err, context) => {
    // context: 'camera_start' | 'analyze'
  },
  // scorerFn: ({ perception, frameMeta, modeSpec, config, options }) =>
  //   ({ horizon, lighting, framing, headroom, jointCut, face, total })
  //   ^ Hook thay bộ chấm điểm Tầng 3 bằng ONNX Tầng 6 (phải khớp đúng chữ ký này — xem Mục 0!)
});

await core.init();   // Tải config.json (+ poses.config.json & video-rules.json nếu có)
await core.start();  // Xin quyền camera & IMU song song, bật FrameLoop, tải lười MediaPipe ở nền
```

### Danh sách hàm điều khiển & truy xuất
| Nhóm | Hàm | Mô tả |
| --- | --- | --- |
| Vòng đời | `init()`, `start({ deviceId } = {})`, `stop()` | Khởi tạo, mở camera (hoặc cam ngoài USB-C qua `deviceId`), đăng ký `onDevicesChange` + `onTrackEnded`, dừng sạch tài nguyên |
| Chế độ & Tùy chọn | `setMode('general'\|'portrait'\|'landscape'\|'food')` | Đổi bộ luật thể loại & lịch quét model |
| | `setPoseEnabled(boolean)` | Bật/tắt chế độ sửa dáng 2D |
| | `setCameraPoseMode('auto'\|'rear'\|'front_handheld'\|'front_tripod')` | Đặt chế độ ưu tiên khớp dáng (`front_handheld` tự bỏ qua tay cầm máy) |
| | `setAcceptBacklight(boolean)` | Bỏ qua phạt & cảnh báo `'backlight'` ngay lập tức kể cả giữa `guidanceHoldMs` |
| | `cyclePose(step = 1)` | Đổi qua lại các dáng tương thích mà **không làm mất `stateLock`** |
| Camera & Khung | `listCameraDevices()`, `selectCameraDevice(deviceId)`, `flipCamera()` | Chọn nguồn camera sau/trước/USB-C Action Cam; hỗ trợ retry/rollback single-ISP, tự tăng `cameraResetSeq` & xóa đệm |
| | `setAspectRatio(ratioId)`, `applyViewportRatio()`, `cycleZoom()` | Đổi tỉ lệ (`4:3`, `16:9`, `1:1`), căn khung viewport, zoom native/CSS fallback |
| Chụp ảnh gốc | `await capture()` | Trả về `{ blob, method, frameMeta, perception, evaluation, poseFeedback, poseMetrics, metrics }` (ảnh sạch overlay, đã cắt đúng tỉ lệ & zoom hiện tại) |
| Theo dõi & Đọc | `subscribe(listener)` | Trả về hàm hủy đăng ký `unsubscribe()` |
| | `getSnapshot()`, `getConfig()`, `getRules()` | Đọc trạng thái mới nhất, cấu hình & luật video |
| | `getAvailableModes()`, `getCompatiblePoses()`, `getSubjectDetectorStatus()` | Danh sách chế độ, dáng tương thích hiện tại, trạng thái MediaPipe (`'idle'\|'loading'\|'ready'\|'fallback'`) |

### Lưu ý kỹ thuật quan trọng cho Máy B (cập nhật Wave 2 Iteration 2)
- **Tầng 1 — Single-ISP & USB-C resilience (Wave 2 Iter 2):** `CameraController.start()` bắt lỗi `NotReadableError`/`AbortError` khi `prevStream` đang hoạt động: tách listener `'ended'`, dừng `prevStream`, chờ `camera.singleIspRetryDelayMs` (`80 ms`), thử `getUserMedia` lại; nếu thất bại sẽ rollback best-effort về stream trước rồi mới ném lại lỗi gốc (có guard `_lifecycleGen !== callGen` sau `play()` và `setZoomLevel()` để tránh chạy tiếp nếu `stop()` được gọi đồng thời). Bổ sung `onTrackEnded(cb)`: khi camera ngoài USB-C (chọn theo `deviceId`) mất track đột ngột, lõi tự rơi về `defaultFacingMode` (tăng `cameraResetSeq`) rồi gọi `syncCameraResetSeq()` và `emitUpdate()` trong `createDirectorCore.js`.
- **Tầng 2 — Phân đoạn cảnh thuần JS (`sceneSegmenter.js`, Wave 2 Iter 2):** Chạy trên buffer `160×90` RGBA (0 DOM/OpenCV/WASM), tính `skyRatio`, `waterRatio`, `groundRatio`, `foregroundDetailRatio`, `urbanClutterScore`, `jaggedRatio` và ước lượng đường chân trời ngữ nghĩa RANSAC-lite + OLS. **Iteration 2:** `geometryConfig` là tham số bắt buộc (throw `TypeError` nếu thiếu, xóa toàn bộ 8 fallback cứng `8/24/6/0.1/60/0.45/0.35/0.2`), và `skyBarrierTopRatio: 0.15` đã đưa vào `public/config.json` + validate `[0, 1]`. `GeometryTracker` tự từ chối visual horizon và rơi về IMU khi `urbanClutterScore > maxUrbanVerticalClutter` hoặc `jaggedRatio > maxJaggedRatio`. `perceptionPipeline` đưa thêm tùy chọn `lighting.bands.{bottomDetailRatio,skyRatio,waterRatio}` (đã EMA và validate `[0, 1]` trong Schema 14.3).
- **Tầng 2 — Chế độ Đồ ăn (`food`) & nhóm (`>= 2` người) (Wave 2 Iter 2):**
  - `ObjectDetector` mở rộng allowlist `['person', ...foodCategories]` với `normalizeDetectorPersonBox` lọc **chặt** `categoryName === 'person'` (đồ ăn không bao giờ cộng vào `personCount`).
  - **Iteration 2:** thêm `isConfidentPersonDetection(detection, minScore)` dùng cho cả `cachedPersonOnlyCount` và `freshPersonOnlyCount` (tránh detection `'person'` `[0.30, 0.40)` vô hiệu hóa `FaceLandmarker` hoặc giữ stale `_cachedPoseList`).
  - `extractFoodDetections()` lọc độ tin cậy/diện tích, NMS, và gom cụm đĩa gần nhau theo `foodMaxClusterMergeGap`.
  - Ở `mode === 'food'`: chỉ chạy `ObjectDetector` mỗi `foodScanIntervalMs: 400` (bỏ qua Face/Pose/FaceMesh để mát máy), truyền `subjectBoxNorm: foodBoxNorm` vào `lighting.js` để đo bóng/luma trực tiếp trên đĩa (giữ nguyên `backlitDiff`), **giữ nguyên `primaryBoxNorm`** trong `_smoothSubjects()` dù `personCount === 0`, và **không** fallback `primaryBoxNorm` sang người nền khi `foodCount === 0`.
  - Ở `mode === 'landscape'`: bỏ qua Face/Pose/FaceMesh, chỉ quét `ObjectDetector` mỗi `landscapePersonScanIntervalMs: 1200`; phát `avgVisibility: 0` (đã bỏ cứng `0.6`, đồng thời đổi `?? 0.6` → `?? 0` khi chưa có landmark).
  - Khi `rawPersonCount >= 2`: xuất `groupBoxNorm` (gán làm `primaryBoxNorm`), `groupEdgeClipped`, đồng thời giữ `primaryPersonBoxNorm` cho người chính.
- **Core (`createDirectorCore.js`, Iteration 2):** `setMode()` gọi `perceptionPipeline?.reset()` khi chuyển đổi chế độ để xóa sạch `sceneDiagnostics` và bộ đệm chống nhấp nháy cũ.
- **Tầng 3–4 — Chế độ & tương thích hướng mũi tên (Wave 2):**
  - `scorer.js`: sửa điểm đứt gãy `scoreHeadroomBaseline()` tại `top === headroomMax` (`0.25 -> 0.251`) khớp với `portrait.js`.
  - `food.js`: thêm `food_edge_clip`, `food_too_far`, `food_center` có hướng (`trái/phải/lên/xuống`) và `food_pitch` có hướng (`< angle45PitchMinDeg` vs giữa 45° và flat-lay).
  - `landscape.js`: kết hợp `bottomDetailRatio` (an toàn tương thích ngược nếu thiếu), hướng dẫn `skyRatio` có hướng (`Hạ máy...`/`Nâng máy...`), và nới chấp nhận đường chân trời giữa khung khi `waterRatio >= waterReflectionRatioMin`.
  - `portrait.js` & `general.js`: thông điệp `'framing'` có hướng (`cx < nearest` → `"Đưa chủ thể sang phải một chút"` else trái) khớp đúng `resolveGuidanceArrowDirection` ở `src/layer5/canvasRenderer.js` của Máy B! `portrait.js` thêm phạt `groupEdgeClipPenalty: 0.45` (`key: 'joint_cut'`) và thông điệp headroom nhóm khi `personCount >= 2`.
- **Tương thích `public/poses.config.json` của Máy B (8 pose, 10 luật):** `public/poses.config.json` trên `c881f72` dùng `left_arm_raise_deg` (không phải `shoulder_tilt_deg`). Cả 10 luật thực tế (trong tổng 16 luật hỗ trợ) đều đã có sẵn trong `src/layer4/poseGuidance.js` và đã được kiểm chứng nguyên văn trong `tests/poseGuidance.test.js` (`85/85 pass`).
- **Quy ước `frameMeta.imu.pitchDeg` (Worker A1):** `0°` = ngang tầm mắt (`eye`), `+45°` = nghiêng xuống chụp đồ ăn, `+90°` = flat-lay nhìn thẳng xuống (`high`), `< 0°` = ngước lên trời (`low`).
- **Định dạng 16 `rule` hỗ trợ trong `poseGuidance.js`:** `shoulder_yaw_deg`, `shoulder_tilt_deg`, `left_elbow_angle`, `right_elbow_angle`, `head_tilt_deg`, `left_knee_angle`, `right_knee_angle`, `torso_lean_deg`, `head_yaw_ratio`, `chin_pitch_ratio`, `left_arm_raise_deg`, `right_arm_raise_deg`, `left_wrist_height_ratio`, `right_wrist_height_ratio`, `hip_shift_ratio`, `stance_width_ratio`.
- **Chuẩn tọa độ:** Toàn bộ tọa độ `0.0 → 1.0` ở Tầng 2–4 đã chuẩn hóa theo đúng vùng ảnh **đã cắt theo `aspectRatio`, đã zoom, và đã lật gương `mirrorX`** khi dùng cam trước.
- **Lưu ý desktop không có IMU (`hasImu === false`):** `buildCameraFrameMeta()` xuất `rollDeg: 0, pitchDeg: 0, shakeScore: 0` → `GeometryTracker` trả `horizonSource: 'imu'`, `horizonConfidence: 1.0`, `isSteady: true` sau 500 ms. UI Tầng 5 nên kiểm tra `snapshot.state.imuState.hasImu`.
- **Tự đặt lại `cameraPoseMode` khi đổi hướng camera:** `flipCamera()` và `selectCameraDevice()` tự đặt lại `cameraPoseMode = 'auto'` khi `cameraFacing` đổi (`rear` ↔ `front`).
- **Giữ mát máy & chunk lazy:** Duy trì `analysisIntervalMs: 200` (5 Hz). `@mediapipe/tasks-vision` luôn được tải động ở chunk riêng (`dist/assets/vision_bundle-*.js`).

---

## 4. Đồng bộ Git & Luật an toàn (Mục 13.1)

Trước khi bắt đầu ghép nhánh trên Máy B:
```bash
git fetch origin
git checkout feat/core-camera-and-algorithms
git pull origin feat/core-camera-and-algorithms
npm install
npm test
npm run dev
```

- **CẤM** push trực tiếp vào `main`.
- **CẤM** tự động merge PR #1–#6 (tuân thủ chốt chặn con người Human-in-the-loop).
- Mỗi PR giải quyết 1 mục tiêu rõ ràng và ghi đủ 3 mục: *Thay đổi gì*, *Cách kiểm chứng*, *Rủi ro/ảnh hưởng*.
