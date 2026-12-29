# Hợp nhất Schema Chuẩn (`Spec_001` §14 + `Spec_002` §2–3 + `core` + `ui` + `worker.py`)

Tài liệu này là bản mở rộng chính thức từ `m4_schema_unification.md` (Milestone M4, đã cập nhật sau Vòng Kiểm chứng M5b — Iteration 2), hợp nhất đầy đủ:
- **`Spec_001_AI_Photography_Director_v0.4_Master.docx` §14** (SSOT)
- **`docs/Spec_002_Scene_Lighting_and_MachineB_Addendum.md` §2 & §3**
- **`origin/feat/core-camera-and-algorithms` (`PR #6`, commit `1ec3459`)** — `src/contracts/schemas.js`, `public/config.json` (322 leaf keys)
- **`origin/feat/ui-ux-svg-and-training` (commit `2d8fa24`)** — `public/poses.config.json` (8 poses), 5 ID SVG chuẩn
- **`machine-b-worker/worker.py`** (worker Discord + Ollama RTX 5060 Ti cục bộ)

**Nguyên tắc tương thích ngược (đã đính chính theo `reviewer_2` Finding 3):**
- Hàm **`validatePoseConfig` gốc chưa sửa** trong `origin/feat/core-camera-and-algorithms` (`src/contracts/schemas.js:652-728`) **TỪ CHỐI `8/8` mẫu dáng trong `poses.calibration_draft.json`** vì `seg-legs` dùng `rules[]` không có `rule`+`range`.
- Hàm nâng cấp đề xuất **`validateUnifiedPoseConfig` / `validateUnifiedPoseCatalog`** (thay thế `validatePoseConfig`) mới là hàm **tương thích ngược `100%`** với cả **`8/8` dáng cũ (`ui/public/poses.config.json`)** lẫn **`8/8` dáng nháp mới (`poses.calibration_draft.json`)**. Do đó khi triển khai, **phải nâng cấp `core/src/contracts/schemas.js` TRƯỚC khi merge `rules[]`-only vào `public/poses.config.json`**.

---

## 1. Giải thích thuật ngữ "Máy A / Máy B" (tránh nhầm 3 nghĩa)

Trong repo và các tài liệu/skill hiện có, cụm từ **"Máy A / Máy B"** đang mang **3 nghĩa khác nhau** tùy nguồn:

| Nguồn | Nghĩa của **Máy A** | Nghĩa của **Máy B** |
|---|---|---|
| **`Spec_001` v0.4** (quy trình Git 2 máy) | Laptop lập trình chính (một trong 2 máy dev phối hợp qua Git/PR) | Laptop lập trình thứ hai (phối hợp qua nhánh riêng & PR, không push thẳng `main`) |
| **`Spec_002` Addendum** (`machine-b-worker/worker.py`) | App PWA / luồng phân tích realtime trên điện thoại / trình duyệt | Máy PC Windows có **RTX 5060 Ti (8GB VRAM)** chạy **Discord Bot + `yt-dlp` + `faster-whisper` + `ffmpeg` + Ollama (`qwen2.5vl:7b`)** để học video offline |
| **Skill `drive-perception-calibration`** (phân tách ranh giới code) | Nhánh / ranh giới **Perception** (`feat/core-camera-and-algorithms`: `public/config.json`, `src/contracts/schemas.js`, `src/layer2..layer4`, `tests/*.test.js`) | Nhánh / ranh giới **UI / SVG / Pose / Training** (`feat/ui-ux-svg-and-training`: `src/layer5/*`, `src/layer6/*`, `src/style.css`, `index.html`, `public/sw.js`, `public/manifest.webmanifest`, `public/icon-*.png`, `public/assets/poses/*`, `public/poses.config.json`, `public/ui.config.json`, `training/*`) |

> **Quy ước trong bộ tài liệu `docs/calibration-5482-5483/`:** Luôn ghi kèm ngữ cảnh, ví dụ *"Máy A (ranh giới perception Layer 2–4)"*, *"Máy B (ranh giới UI/pose Layer 5–6)"*, hoặc *"worker RTX 5060 Ti (`worker.py`)"*.

---

## 2. Bảng thống nhất Enum giữa 5 nguồn

| Trường | `Spec_001` / `core` | `Spec_002` §1–3 | `worker.py` | Chuẩn hợp nhất | Quy tắc ánh xạ |
|---|---|---|---|---|---|
| Hướng sáng (`lightDirection` / `lightingTags`) | *(chưa có)* | §2.1: `left\|right\|top\|center\|even\|backlight`<br>§2.2: `backlight\|top-right\|top-left` | `front\|side-left\|side-right\|top\|backlight\|soft\|hard\|night` | **Runtime `FrameAnalysis.lightDirection`:** `left\|right\|top\|center\|even\|backlight\|front` *(7 giá trị; giữ 6 giá trị gốc §2.1 + bổ sung `front` để phân biệt rõ xuôi sáng với `even`)*<br>**Pose `lightingTags[]`:** `backlight\|front\|left\|right\|top\|top-left\|top-right\|center\|even\|soft\|hard\|night` | `side-left` → `left`, `side-right` → `right`. **Bản mẫu M3 Iteration 2 đã phát chuẩn `left`/`right` (không còn phát `side-left`/`side-right`).** Khi `lightDirection === "even"`, runtime M3 phát **`["even"]`** (không tự mở rộng sang `["even","front","soft"]`; `soft`/`hard` là tag tùy chọn ở tầng Pose catalog). |
| Góc máy (`cameraAngle` / `cameraAngleGroup`) | `eye\|low\|high` | `eye\|low\|high` | `low\|eye_level\|high\|top_down\|null` | **`cameraAngleGroup`: `eye\|low\|high`** | `eye_level` → `eye`, `top_down` → `high`, `null` → `eye` (có thể giữ `rawCameraAngle` làm trường mô tả tùy chọn). |
| Cỡ khung (`framing` / `frameScale`) | `close_up\|half_body\|full_body` | `close_up\|half_body\|full_body` | `full_body\|half_body\|close_up\|wide_scene\|null` | **`frameScale`: `close_up\|half_body\|full_body`** | **Không** gán `wide_scene` vào `frameScale`; tách sang `shotFraming: "wide_scene"` hoặc mode `landscape`. |
| Bối cảnh (`sceneType` / `sceneTags`) | *(chưa có)* | `indoor\|outdoor\|forest\|city_depth\|building_corner\|minimal_wall\|backlit_art\|unknown` | thiếu `unknown` | Đủ **8 nhãn chuẩn** (bổ sung **`unknown`**) | Thêm `unknown` vào JSON prompt của `worker.py`. |
| Mô hình chân (`legModel`) | ankle-only | `hip_knee_foot_ref` | *(chưa có)* | **`hip_knee_foot_ref` \| `hip_knee_ankle`** | Mặc định **`hip_knee_foot_ref`** (không phụ thuộc riêng cổ chân). |
| Trạng thái dáng (`status`) | *(chưa có)* | `"draft"` | `"draft"` | **`draft\|reviewed\|approved\|deprecated`** | `worker.py` và bộ hiệu chuẩn này luôn xuất `"draft"`. |
| Trạng thái vẽ SVG segment (`segmentRenderStates`) | `idle\|locked\|pose_locked\|active` (`canvasRenderer.js`) | "ẩn hoặc vẽ nét đứt mờ" | *(chưa có)* | Additive **`visible\|fallback\|dashed_occluded\|hidden`** | Giữ nguyên 5 ID `#seg-torso`, `#seg-left-arm`, `#seg-right-arm`, `#seg-head`, `#seg-legs`, `viewBox="0 0 1000 1000"`, nét đôi Double-Stroke, **không `<text>`**. |

---

## 3. Hợp đồng Runtime `FrameAnalysis` & Chính sách Chân trời (`Spec_002` §2.1 & §2.3)

### 3.1. `FrameAnalysis` mở rộng (tương thích ngược `lighting.js`)
- Dùng kích thước bảo toàn tỉ lệ khung (area budget `analysisTargetArea: 14400`, với 9:16 portrait → **`90×160`**, **không** kéo méo `96×54`). Kiểm tra số nguyên dương (`Number.isInteger(width) && width >= 1`, tương tự `height`) và kẹp giá trị RGB đầu vào về `[0, 255]`.
- `timestampMs`: bắt buộc dùng **epoch ms** (`Date.now() >= epochMinTimestampMs`) thay vì monotonic `performance.now()` / `rAF`.
- Fail-close: `derivePoseBoxes` mặc định `v`/`p` thiếu hoặc không hữu hạn về **`0`** (không phải `1`) và luôn trả đầy đủ 7 khóa box (kể cả `upperBodyBoxNorm: null` khi `landmarks.length < 33`). `analyzeLightingAndScene` kiểm tra bắt buộc mọi khóa số trong `lightingConfig` (ném `TypeError` nếu `{}` hoặc thiếu `faceSkinPercentile`).
- Trường cốt lõi (song song với `core/src/layer2/lighting.js` như `frameMeanLuma`, `overexposedPct`, `underexposedPct`, `faceMeanLuma`, `faceContrast`, `isFaceBlownOut`, `bands`):
  - `avgLuma`, `brightestRegion` (`top-left|top-center|top-right|mid-left|center|mid-right|bottom-left|bottom-center|bottom-right`), `lightDirection`, `lightingTags[]` (chuẩn `left`/`right`), `isBacklit`, `backlitDiff`
  - **Bất biến `backlitDiff`:** Khi `isBacklit === false`, `backlitDiff` **luôn `< backlitDiffWarn (35)`** (giá trị tương phản EV thô chưa chặn được giữ nguyên ở `backlitDiagnostics.rawBacklitDiff` và `backlitDiagnostics.rawStopDiffVsFace`). Khi dùng vào `scoring.js`, nên kết hợp kiểm tra cờ `isBacklit`.
  - Tên trường chẩn đoán da mặt: **`backlitDiagnostics.faceSkinPercentileLuma`** *(đã đổi từ `faceSkinP75Luma` gây hiểu nhầm vì `faceSkinPercentile = 0.5`)*.
  - `greenRatio`, `edgeDensity`, `verticalEdgeRatio`, `sceneCandidates[]` (không loại trừ lẫn nhau, vd `["forest", "outdoor"]` hoặc `["indoor", "backlit_art"]`)
  - Chẩn đoán vật lý: `ceilingSuspect`, `suppressCeilingAsSky`, `horizonPolicy`, `stopDiffRingP90VsTopBg`, `stopDiffRingP90VsFace`, `triggeredBy`, `isRearFacing` *(cảnh báo: **`isRearFacingCalibrated: false`** — không dùng để chặn Path B!)*
- **Tương thích test `food` mode (`lighting.test.js:124`):** Test gốc kiểm tra `withDish.backlitDiff === base.backlitDiff`. Khi đưa vào `core/src/layer2/lighting.js`, phải **chỉ** áp dụng `backlitDiff` nhận biết chủ thể (pose/portrait) khi ở chế độ chân dung/có landmarks hoặc tách riêng trường `legacyBorderCenterDiff` để không phá test `food`.
- **Chi tiết `faceBlownOutPixelLuma`:** `core/src/layer2/lighting.js:265` dùng `overexposedLuma (245)` thay vì `faceBlownOutLuma (235)`. Tách rõ khóa `lighting.faceBlownOutPixelLuma: 245` trong `config.lighting_pose.proposal.json`.

### 3.2. `horizonPolicy` & cổng chống nhầm trần nhà trắng thành trời xanh
- `resolveHorizonPolicy(sceneCandidates, geometryConfig, ceilingSuspect)`:
  - `indoor` hoặc `ceilingSuspect === true` → **`"imu_primary"`** (chỉ ưu tiên IMU vật lý, không bám cạnh bàn/tủ/trần).
  - `outdoor` / `city_depth` / `forest` / `building_corner` (và không có trần nhà nghi ngờ) → **`"imu_cross_check_visual"`**.
  - `unknown` → **`"imu_primary"`**.
- `shouldSuppressCeilingAsSky(ceilingDiagnostics, sceneConfig)`: trả `true` khi vùng nền phía trên sáng, độ bão hòa thấp (`sat <= indoorCeilingMaxSat`) và đồng nhất (`std <= indoorCeilingMaxStd`), chặn `sceneSegmenter.js:248` dán nhãn `day` sky cho trần nhà trắng. *(Lưu ý giới hạn: trời u ám trắng ngoài trời cũng có thể khớp điều kiện này — xem `README_REPORT_VI.md` §9.)*

---

## 4. Hợp nhất `PoseConfig`, `PoseFeedbackState` & Dữ liệu Layer 2

### 4.1. Backward-compatible `segments[]` trong `poses.config.json`
- Một segment hợp lệ trong **`validateUnifiedPoseConfig`** khi có:
  - **`rule` + `range`** (`Spec_001` §14.5a), **HOẶC**
  - **`rules[]` không rỗng** (`Spec_002` §3.4), **HOẶC** cả hai.
- Các ràng buộc kiểm tra đã siết chặt trong `validateUnifiedPoseConfig` / `validateUnifiedPoseCatalog` (Iteration 2):
  - `viewBox` phải đúng bằng **`"0 0 1000 1000"`**; `segments[]` không được rỗng; **không trùng** `seg.id` trong cùng 1 pose và **không trùng** `pose.id` trong catalog.
  - `rule` và `fallbackRule` phải thuộc tập tên rule hợp lệ (`VALID_RULE_NAMES`).
  - `occludedJoints` (cấp pose và cấp segment) phải thuộc tập 33 tên mốc chuẩn **`POSE_LANDMARK_NAMES`**, và chỉ khai báo khớp đúng phân đoạn (đã bỏ `"right_knee"` khỏi `seg-right-arm.occludedJoints` của `draft_side_profile_occluded_01`).
  - Kiểm tra `rangesByAngleGroup` và `fallbackRangesByAngleGroup` ở **cả** segment dùng `rules[]` lẫn từng sub-rule trong `rules[]`.
- Trường mở rộng tùy chọn trên **segment / sub-rule**:
  - `fallbackRule`, `fallbackRange` (vd `left_upper_arm_angle` khi `left_elbow_angle` mất cổ tay).
  - **`unsigned?: boolean`** và **`fallbackUnsigned?: boolean`** (mặc định **`false`** — **không** suy đoán `Math.abs` từ `range[0] >= 0`! Nhờ đó `head_tilt_deg: [1, 24]` từ chối đúng `-17.28°`).
  - `rangesByAngleGroup?: { eye?: [min, max], low?: [min, max], high?: [min, max] }` và `fallbackRangesByAngleGroup`. Nếu thiếu nhóm góc máy hiện tại, engine fallback về `range` / `fallbackRange`.
  - `legModel?: "hip_knee_foot_ref" | "hip_knee_ankle"`.
  - `occludedJoints?: string[]` (cấp pose hoặc segment — luôn chịu kiểm soát bởi `pose.occlusionAllowed` và `config.pose.occlusion.allowFallbackOnDeclaredOcclusion`, không cho phép bypass khi 2 cờ này là `false`).
- Trường mở rộng tùy chọn cấp **Pose**:
  - `name`, `occlusionAllowed` (bool), `occludedJoints` (`string[]`), `sceneTags`, `lightingTags`, `layoutHint`, `sourceVideo`, `calibrationMeta`, `status`.
- **Kiểm chứng tương thích thực tế:**
  - `validateUnifiedPoseCatalog`: **`8/8`** cho `poses.calibration_draft.json` mới và **`8/8`** cho `remote_ref/ui/public/poses.config.json` cũ.
  - Unmodified `remote_ref/core/src/contracts/schemas.js:validatePoseConfig`: **`8/8`** cho dáng cũ, **`0/8`** cho dáng nháp mới (do `seg-legs` dùng `rules[]`).

### 4.2. Trường cộng thêm trên `PoseFeedbackState` (`Spec_001` §14.5b)
- Giữ nguyên 7 trường gốc: `enabled`, `fallbackStatic`, `selectedPoseId`, `renderTransform`, `activeSegmentId`, `lockedSegmentIds`, `isPoseLocked`.
- Bổ sung cộng thêm:
  - `segmentRenderStates`: `{ [segmentId]: "visible" | "fallback" | "dashed_occluded" | "hidden" }`
  - `occludedSegmentIds`: `string[]`
  - `fallbackUsedSegments`: `string[]`
  - `legStatus`: `"normal" | "crossed_legs_pending" | "crossed_legs_authentic" | "lr_swap_suspected" | "shin_tangle_suspected" | "insufficient_data"`
  - `kneeCutJoints`: `string[]`
  - `exemptedLegJoints`: `string[]`
  - `frameScale`, `postureBase`

### 4.3. Nội bộ Layer 2 (`subjects.js`) & Quy ước `mirrorX`
- Giữ `landmarks2D` `{x, y, v}` theo Schema 14.3, nhưng lưu thêm bản **raw chưa clamp** `{x, y, z, v, p, inFrame, insideSafeFrame, effectiveVis}` nội bộ.
- **Fail-close:** Mọi giá trị `v`/`p` thiếu hoặc `NaN` bị ép về **`0`** (không mặc định `1`).
- Chính sách mặc định: **`visibilityMode = "presence_gated_min"`** (`inFrame && p >= minJointPresence ? Math.min(v, p) : 0`, `outOfFrameMargin = 0.02`, `minJointPresence = 0.35`). Ba khóa chuỗi `visibilityMode`, `footRef.policy`, `kneeHeightDiff.normMethod` đều **bắt buộc** khai báo tường minh trong config (thiếu/sai ném `TypeError`).
- **NMS chống nhân bản chính mình (`numPoses >= 2`):** dùng **clamped box IoU** (`0.55`) + `poseDuplicateCenterDistMax` (`0.08`) + **`poseDuplicateTorsoRatioMax` (`0.85`)**. Yêu cầu khớp thân đạt `effectiveVis >= minPostureJointVisibility` trong `getTorsoMeta` (chặn ghost torso `v=0.05/p=0.01` gộp nhầm 2 người tách biệt) và **bù `aspectRatio`** khi tính `centerDist`/`torsoRatio` (tránh gộp giả ở tỉ lệ 16:9).
- **Quy ước `mirrorX` (camera trước):**
  - Khi **`mirrorX: true`**, engine giả định `rawPoseList` đang nằm trong không gian đã lật ngang gương (`x → 1 - x`) và tự **lật ngược `x → 1 - x` trước khi tính mọi góc/chỉ số có dấu** (`lower_leg_angle`, `head_tilt_deg`, `upper_arm_signed_deg`, `hipDx`, `ankleDx`).
  - Nếu app chủ chỉ lật gương `<video>` bằng CSS và chạy MediaPipe trên khung gốc chưa lật, hãy truyền **`mirrorX: false`** vào `PoseEngineV2` và chỉ lật hiển thị ở Layer 5.

---

## 5. Quy ước Toán học, Trục 0° / 90° / 180° & Dấu (Bù Aspect Ratio)

Mọi vector đều bù tỉ lệ khung: `dx_iso = (x2 - x1) * aspectRatio`, `dy_iso = y2 - y1` (với khung dọc 9:16: `aspectRatio = 540/960 = 0.5625`).

| Rule | Khớp sử dụng | Công thức & Quy ước dấu |
|---|---|---|
| `left/right_elbow_angle` | `shoulder, elbow, wrist` | Góc trong tại `elbow` (`0..180°`). |
| `left/right_upper_arm_angle` | `shoulder, elbow` | **Khớp 100% `poseMetrics.js:armRaiseDeg`:** `acos(clamp(dy_iso / hypot(dx_iso, dy_iso), -1, 1)) * 180/π`. `0°` = buông thẳng xuống, `90°` = ngang vai, `180°` = giơ thẳng lên trời. |
| `left/right_upper_arm_signed_deg` | `shoulder, elbow` | `atan2(dx_iso, dy_iso) * 180/π` (`[-180, 180]°`). `0°` = xuống, `+90°` = sang phải ảnh, `-90°` = sang trái ảnh. |
| `left/right_elbow_rel_shoulder_y` | `shoulder, elbow, hips` | `(elbow.y - shoulder.y) / torsoHeight`. `< 0` = khuỷu cao hơn vai. |
| `left/right_elbow_to_head_dist` | `elbow, ears/nose` | `hypot((e.x - head.x) * ar, e.y - head.y) / headWidth`. |
| `chin_pitch_ratio` | `nose, eyes/ears, shoulders` | `(nose.y - earRef.y) / shoulderWidth` *(đã sửa bỏ phép chia dư `/ ar` — bất biến across 9:16..16:9!)*. |
| `left/right_thigh_angle` | `hip, knee` | Góc không dấu từ trục dọc hướng xuống `+y`: `0°` = đứng thẳng, `90°` = đùi nâng ngang. |
| `thigh_spread_angle` | `l_hip, l_knee, r_hip, r_knee` | Góc trong giữa 2 vector đùi (`0..180°`). |
| `knee_height_diff` | `l_knee, r_knee, hips` | `\|lk.y - rk.y\| / avgThighLength` (mặc định; cấu hình đổi sang `torso_height` / `frame_height` qua `pose.kneeHeightDiff.normMethod`). Biên độ nháp làm tròn **ngoài** (`floor(min*1000)/1000`, `ceil(max*1000)/1000`) → **`0` OOE trên `8/8` dáng `FULL`**. |
| `left/right_lower_leg_angle` | `knee, foot_ref` | **Có dấu:** `atan2((foot_ref.x - knee.x) * ar, foot_ref.y - knee.y) * 180/π`. `0°` = cẳng chân thẳng đứng, `+` = bàn chân lệch phải ảnh so với gối, `-` = lệch trái ảnh. |
| `left/right_knee_angle_foot_ref` | `hip, knee, foot_ref` | Góc trong tại gối (`0..180°`), không cần `ankle`. |
| `foot_ref` tie-break (`filtered_foot_priority`) | `foot_index, heel, ankle` | **Bước 1 (lọc):** Loại mốc thiếu, `v`/`p` không hữu hạn, ngoài khung (`requireInFrame: true`), `p < minFootPresence (0.35)`, hoặc `v < minFootVisibility (0.45)`. **Bước 2 (chọn):** Xếp hạng theo **`effectiveVis = Math.min(v, p)`** *(đã sửa từ raw `v`, khắc phục `5483_full #130 right`)*; ưu tiên `preferredOrder: ["foot_index", "heel", "ankle"]`, `foot_index`/`heel` thắng `ankle` nếu nằm trong biên `footPriorityMargin (0.12)`. |

> **Lưu ý thang đo `knee_height_diff` vs `Spec_002` §3.4:** Ví dụ mẫu `stairs_cross_leg_01` trong `Spec_002` §3.4 viết `[0.06, 0.22]` là theo thang **`frame_height`**. Khi chuyển sang **`avg_thigh_length`** (bất biến tỉ lệ zoom), ngưỡng thực nghiệm cho động tác nhấc gối/bước bậc (`5482 t=58.5–60.0s`) là **`[0.862, 1.307]`** (đứng thường median `0.0338`). Mọi tệp pose phải ghi `calibrationMeta.kneeHeightDiffNorm`.

---

## 6. Tổng hợp mở rộng `config.json` (`config.lighting_pose.proposal.json`)

Gộp sạch không xung đột từ **`remote_ref/core/public/config.json` (`322` leaf keys)** + đề xuất M3 (`+110` keys) + đề xuất M4 (`+59` keys, gồm `subjects.postureWeights.*` `+9` và `pose.legCrossing.{flipMagnitudeMultiplier,ankleJumpMultiplier}` `+2`) = **`491` leaf keys** (`0` xóa, `0` sửa khóa cũ, `0` xung đột giữa M3 & M4; `validateConfig` gốc = `valid: true`).

| Mục cấp cao (`top-level`) | Gốc (`core`) | Sau gộp (`proposal`) | Thay đổi | Ghi chú chính |
|---|---:|---:|---:|---|
| `camera` | 13 | 13 | `0` | Giữ nguyên |
| `horizon` | 5 | 5 | `0` | Giữ nguyên |
| `imu` | 9 | 9 | `0` | Giữ nguyên |
| `loop` | 1 | 1 | `0` | Giữ nguyên |
| `aspectRatios` | 1 | 1 | `0` | Giữ nguyên |
| `defaultAspectRatioId` | 1 | 1 | `0` | Giữ nguyên |
| `modes` | 34 | 34 | `0` | Giữ nguyên |
| **`lighting`** | 21 | **121** | **`+100`** | `analysisTargetArea`, `epochMinTimestampMs`, `faceBlownOutPixelLuma`, `pose*`, `ceiling*`, `ring*`/`halo*`, `faceSkinPercentile`, `backlit*`, `frontLight*`/`sideLight*`, `green*`/`edge*`, `forest*`/`cityDepth*`/`buildingCorner*`/`skyBlue*` |
| **`geometry`** | 22 | **26** | **`+4`** | `indoorHorizonPolicy`, `outdoorHorizonPolicy`, `unknownHorizonPolicy`, `indoorSceneSuppressVisual` |
| **`sceneSegmentation`** | 62 | **68** | **`+6`** | `indoorCeilingSuppressEnabled`, `indoorCeilingTopRatio`, `indoorCeilingMinLuma`, `indoorCeilingMaxSat`, `indoorCeilingMaxStd`, `indoorCeilingMinBrightFrac` |
| **`subjects`** | 89 | **109** | **`+20`** | `minJointPresence`, `visibilityMode`, `outOfFrameMargin`, `minLowerBodyPresence`, `poseDuplicateTorsoRatioMax`, `kneeCut*`, `minFootPresentPresence`, **`postureWeights.*` (9 khóa mới)** |
| **`pose`** | 31 | **67** | **`+36`** | `deviationMinSpanRatio`, `legModel`, `footRef.*`, `kneeHeightDiff.*`, `occlusion.*`, `legCrossing.*` (**thêm `flipMagnitudeMultiplier`, `ankleJumpMultiplier`; đã gắn hoạt động `swapResetJumpMax`**), `renderStates.*` |
| **`scoring`** | 33 | **36** | **`+3`** | `portrait.jointCutPenaltyPerJoint`, `portrait.kneeCutPenalty`, `portrait.exemptLegsOnUpperBodyScales` |
| **Tổng cộng** | **322** | **491** | **`+169`** | **`0` xung đột, `0` khóa gốc bị sửa/xóa** |

### Kiểm toán khóa chưa tham chiếu & khóa trùng lặp (`reviewer_2` Finding 4, `reviewer_1` Finding 2)
- **Đang dùng (giữ nguyên):** `lighting.backlitFallbackCenterMaxLuma` (dùng trong nhánh `fallback_grid` không có trần), `pose.legCrossing.swapResetJumpMax` (**đã gắn hoạt động** trong `detectCrossedAndSwap` để reset `persistCrossed` khi `midHipJump >= 0.35`).
- **`0` tham chiếu trong `sim_code/` (cần dọn hoặc gắn khi port sang `src/`):**
  - `lighting.backlitFallbackClipMinPct: 1` (khóa dư từ đề xuất M3).
  - `sceneSegmentation.indoorCeilingTopRatio: 0.22` (dành cho `sceneSegmenter.js`; analyzer M3 hiện dùng `lighting.ceilingBandRatio`).
  - Các khóa khai báo dành riêng cho tầng Layer 4/5 chưa mô phỏng: `pose.renderStates.{states,occludedDashPattern,occludedAlpha,fallbackAlpha}` và `scoring.portrait.{jointCutPenaltyPerJoint,kneeCutPenalty,exemptLegsOnUpperBodyScales}`.
- **Khóa trùng lặp giá trị (rủi ro lệch cấu hình về sau):**
  - `sceneSegmentation.indoorCeiling{MinLuma,MaxSat,MaxStd,MinBrightFrac}` lặp lại `lighting.ceiling{MinLuma,MaxSat,MaxStd,MinBrightFrac}` (cần thống nhất 1 nguồn duy nhất khi tích hợp PR #6).
  - `scoring.portrait.jointCutPenaltyPerJoint: 0.25` lặp lại `modes.portrait.jointCutPenaltyPerJoint: 0.25` đã có sẵn ở config gốc.

---

## 7. Checklist đồng bộ `machine-b-worker/worker.py`

1. Bổ sung vào JSON prompt của `qwen2.5vl:7b`: `frameScale`, `cameraAngleGroup`, `postureBase`, `cameraMode`, `occlusionAllowed`, `occludedJoints`, `segments[]` (`fallbackRule`, `fallbackRange`, `legModel: "hip_knee_foot_ref"`, `unsigned`).
2. Chuẩn hóa `lightingTags` (`side-left` → `left`, `side-right` → `right`), bổ sung `unknown` vào `sceneTags`.
3. Tách `wide_scene` ra khỏi `frameScale` (đưa vào `shotFraming`).
4. Luôn xuất `status: "draft"` và bỏ `GIT_AUTO_PUSH` thẳng vào `main` (xem thêm các lỗi vận hành chi tiết trong `README_REPORT_VI.md`).
