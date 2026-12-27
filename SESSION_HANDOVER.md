# Bàn giao phiên làm việc (SESSION_HANDOVER.md)

Cập nhật lần cuối: `2026-12-27` (Wave 3 — Máy A)  
Nhánh Máy A (đang mở PR #6): `feat/core-camera-and-algorithms`  
Nhánh PR mục tiêu: `feat/pwa-and-capture-viec-9-10`  
Nhánh Máy B trên GitHub (chưa merge): `feat/ui-ux-svg-and-training` (`c881f72`)  
Bản deploy HTTPS (production): https://ai-photography-director.pages.dev  
Bản preview nhánh Máy A: https://feat-core-camera-and-algorit.ai-photography-director.pages.dev (Wave 2 Iter 2: https://a986cf32.ai-photography-director.pages.dev; Wave 2 Iter 1: https://3510383e.ai-photography-director.pages.dev)  
Thư mục Google Drive `Dữ l` (**CHỈ hiệu chuẩn nhận dạng Tầng 2 — tuyệt đối KHÔNG train bố cục thẩm mỹ**): `https://drive.google.com/drive/folders/10XVtRrOV0oX8UsZl-_xEdsy2xF5f83oe`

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
| **Phạm vi chính** | `src/contracts/schemas.js`, `public/config.json` (322 keys), `src/layer1/*`–`src/layer4/*`, `src/core/createDirectorCore.js`, `src/main.js` (mỏng), `tools/perception-lab/*`, `tests/*.test.js` (93/93 pass) | `src/layer5/*`, `public/ui.config.json`, `src/style.css`, 8 SVG + `public/poses.config.json`, `src/layer6/*`, icon PNG PWA, `manifest.webmanifest`, `index.html`, `sw.js v2`, `training/*` |
| **Quy trình dữ liệu** | Phân đoạn trời ngày/hoàng hôn/đêm + nước/phản chiếu/mặt trời thuần JS, `foodSalience.js`, `classifySceneContext`, lab tăng dần Drive `Dữ l` (`perception_only_no_aesthetic_layout`) | Chạy Whisper cục bộ chép 5–10 video (Mục 4.3), sửa hợp đồng `onnxScorerAdapter.js`, train/fine-tune ONNX trên Colab (**KHÔNG** dùng ảnh chụp đại trong `Dữ l`), test ghép thiết bị thật |
| **Quy tắc Git** | Không push thẳng `main`, không tự merge PR #1–#6; PR #6 `feat/core-camera-and-algorithms` → `feat/pwa-and-capture-viec-9-10` | Pull Wave 3 từ `feat/core-camera-and-algorithms`, sửa `onnxScorerAdapter.js`, test thực tế trước khi merge (Human-in-the-loop Mục 13.1) |

---

## 2. Checklist bắt buộc cho Máy B

1. **Sửa chữ ký `src/layer6/onnxScorerAdapter.js`** theo Mục 0 (nhận `{ perception, frameMeta, modeSpec, config, options }`, không dùng `{ factors, weights }`).
2. **Ghép Wave 3 của Máy A vào nhánh UI:** Pull `feat/core-camera-and-algorithms`, tiêu thụ `snapshot.visualGuides` / `onRenderFrame({ visualGuides })` trong `src/layer5/canvasRenderer.js` để vẽ lưới 1/3, vạch snap chân trời, vòng mặt trời 1/3, khung góc món ăn/người/nhóm và thanh góc `45°/90°`.
3. **Tuân thủ luật Drive `Dữ l`:** Thư mục `Dữ l` (`10XVtRrOV0oX8UsZl-_xEdsy2xF5f83oe`) là ảnh chụp đại — **TUYỆT ĐỐI KHÔNG** dùng để huấn luyện bố cục thẩm mỹ ở `training/*` hay Tầng 6.
4. **Icon PWA PNG (`192×192`, `512×512`) & Whisper (Mục 4.3):** Giữ đồng bộ `manifest.webmanifest`/`index.html`/`sw.js v2`; bổ sung luật từ 5–10 video vào `public/rules/video-rules.json`.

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
    // snapshot = { frameMeta, perception, evaluation, poseFeedback, poseMetrics, visualGuides, metrics, state }
    // state.subjectDiagnostics = {
    //   rawPersonCount, rawDetCount, rawPoseCount, rawFaceCount, backgroundCount,
    //   unmatchedFaceCount, dropoutMisses, stablePersonCount, isCrowd,
    //   foodCount, foodBoxNorm, foodBoxes, foodSource ('detector'|'salience'|'none'),
    //   sceneContext ('general'|'landscape_outdoor'|'person_solo'|'person_group'|'food_only'|'food_with_diner_bg'|'person_with_food'),
    //   groupEdgeClipped, primaryPersonBoxNorm, lastStage
    // }
    // state.sceneDiagnostics = {
    //   skyRatio, skyType ('day'|'sunset'|'night'|'none'), waterRatio, groundRatio,
    //   urbanClutterScore, jaggedRatio, foregroundDetailRatio,
    //   sunPointNorm ({ x, y, radiusNorm } | null), visualMethod
    // } | null
  },
  onRenderFrame: ({ imuState, cameraState, frameMeta, perception, evaluation, poseFeedback, visualGuides, metrics }) => {
    // Hook 60 FPS nhẹ để vẽ thanh cân bằng Apple & visualGuides trực tiếp lên Canvas Tầng 5
    // visualGuides = {
    //   mode, sceneContext,
    //   grid: { thirdsX: [0.3333, 0.6667], thirdsY: [0.3333, 0.6667] },
    //   horizonGuide: { detectedYNorm, detectedAngleDeg, horizonSource, targetYNorm, aligned, direction ('up'|'down'|null) } | null,
    //   sunGuide: { currentNorm: { x, y, radiusNorm }, targetNorm: { x, y }, aligned } | null,
    //   foregroundCue: { needsForeground, zoneYStart } | null,
    //   subjectBoxes: [{ role ('food'|'person'|'group'), box: { x, y, w, h }, aligned, clipped }],
    //   targetPointNorm: { x, y } | null,
    //   pitchGuide: { pitchDeg, targetPitchDeg (45|90), aligned, inFlatLay } | null
    // }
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
| | `getSnapshot()`, `getConfig()`, `getRules()` | Đọc trạng thái mới nhất (gồm `visualGuides`), cấu hình & luật video |
| | `getAvailableModes()`, `getCompatiblePoses()`, `getSubjectDetectorStatus()` | Danh sách chế độ, dáng tương thích hiện tại, trạng thái MediaPipe (`'idle'\|'loading'\|'ready'\|'fallback'`) |

### Lưu ý kỹ thuật quan trọng (cập nhật Wave 3 — Máy A)
- **Tầng 2 — Phân đoạn cảnh Wave 3 (`sceneSegmenter.js`, `< 2.0 ms` trên `160×90`):** Pool typed array tái sử dụng + helper đơn hình (`extractPixelsAndStats`, `markSkyCandidates`, `expandSkyBfs`, `countWaterPixels`, `detectSunDisc`). Hỗ trợ 3 loại trời (`day`/`sunset`/`night`), khóa pitch (`skyMaxCameraPitchDeg: 25`), loại nước giả trên sàn gạch trong nhà (`42% → 0%`), nhận nước phản chiếu hoàng hôn & đĩa mặt trời (`sunPointNorm`).
- **Tầng 2 — IMU-roll guard (`geometry.js`):** Khi `hasImu === true` (hoặc biên gãy/thiếu phủ ngang) và góc đường chân trời thị giác lệch `> visualImuMaxRollDiffDeg` (`5°`) so với IMU, giữ `horizonDeg = imuRollDeg` nhưng bảo toàn `horizonYNorm = medianBoundaryYNorm` (`visualMethod: 'imu_roll_semantic_y'`).
- **Tầng 2 — Nhận dạng hỗn hợp & đồ ăn (`subjects.js`, `foodSalience.js`):** Bổ sung `tabletopPropCategories: ["vase"]`, `foodSalience.js` tách nền đĩa dự phòng khi detector bỏ sót, `classifySceneContext` (7 bối cảnh), `landscapeSkipObjectDetector: true` (`landscape_fast`, `1.9–5.8 ms`), trích xuất đồ ăn từ cache ở `general`/`portrait` không tốn thêm thời gian suy luận. Khi `general` gặp `food_with_diner_bg`, `primaryBoxNorm` khóa vào `foodBoxNorm` và xóa `clippedJoints`.
- **Tầng 4 — Chỉ dẫn trực quan (`compositionOverlay.js`) & `landscape.js`:** `landscape.js` bỏ qua phạt `sky_ground_ratio` trong nhà và tắt cảnh báo ngược sáng khi `options.isSunsetScene === true`. `compositionOverlay.js` xuất tọa độ chuẩn hóa `0..1` trong `visualGuides` (lưới 1/3, vạch snap chân trời tự đổi xanh, chevron hướng nghiêng, vòng mặt trời 1/3, gợi ý tiền cảnh, khung góc món ăn/người/nhóm, thanh góc `45°/90°`).
- **Quy trình lab tăng dần Google Drive `Dữ l` (`tools/perception-lab/`):**
  - `drive-manifest.json` đã ghi sẵn 10 `fileId` Wave 3 với chính sách **`perception_only_no_aesthetic_layout`**.
  - Chạy `node tools/perception-lab/run-drive-sim.mjs --check-new` để dò ảnh mới; `--run-new` chỉ tải & giả lập ảnh chưa có trong manifest; `--mark-learned <report.json>` chỉ do `perception-verifier` gọi sau khi mọi kiểm tra đều đạt.
  - Bộ 3 agent: `drive-perception-scout` → `perception-tuner` → `perception-verifier`, đóng gói thành skill `drive-perception-calibration`.
- **Tầng 1, `poses.config.json`, `pitchDeg`, 16 rule dáng & desktop không có IMU:** Giữ nguyên tương thích ngược 100% từ Wave 2 (`analysisIntervalMs: 200`, `vision_bundle-*.js` tải lười).
- **Tự đặt lại `cameraPoseMode` khi đổi hướng camera:** `flipCamera()` và `selectCameraDevice()` tự đặt lại `cameraPoseMode = 'auto'` khi `cameraFacing` đổi (`rear` ↔ `front`).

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
