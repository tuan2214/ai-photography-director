# Báo cáo Hiệu chuẩn Nhận diện Ánh sáng & Tư thế (`IMG_5482.MOV` & `IMG_5483.MOV`)

> **⚠️ CẢNH BÁO BẢO MẬT (Repo `PUBLIC`):** Repository `tuan2214/ai-photography-director` đang ở chế độ **CÔNG KHAI (`PUBLIC`, `isPrivate: false`)**. Vì lý do quyền riêng tư, gói tài liệu này **chỉ chứa JSON cấu hình, chỉ số tổng hợp và tài liệu Markdown** — **KHÔNG** sao chép bất kỳ video `.MOV`, khung hình `.jpg`/`.png`/`.rgba`, ảnh overlay có hình người hay **Drive File/Folder ID cá nhân** nào vào repo. Toàn bộ ảnh overlay kiểm chứng nằm cục bộ trong thư mục scratch ngoài repo.
> **Lưu ý không commit `PROJECT.md`:** Tệp `PROJECT.md` chưa được theo dõi ở thư mục gốc repo chứa siêu dữ liệu/ID điều phối cục bộ — **KHÔNG** commit tệp này lên repo `PUBLIC` (dùng `git add docs/calibration-5482-5483/` có chọn lọc thay vì `git add .`).

*Phiên bản: **Iteration 2** (đã khắc phục toàn bộ phát hiện từ Vòng Kiểm chứng M5b: `reviewer_1`, `reviewer_2`, `challenger_1`, `challenger_2`, `auditor_1`).*

---

## 1. Tóm tắt điều hành (Executive Summary)

Hai video `IMG_5482.MOV` (**ngược sáng**) và `IMG_5483.MOV` (**xuôi sáng**) chứng minh cả hai thuật toán ánh sáng hiện có đều **đảo ngược nhãn ngược/xuôi sáng** do trần nhà trắng kết hợp áo sẫm màu, đồng thời MediaPipe gán nhầm độ tin cậy cao (`v = 0.70–0.92`) cho cổ chân ảo ngoài khung. Các bản mẫu hiệu chuẩn (chạy hoàn toàn bằng cấu hình JSON, **không viết cứng ngưỡng**) đã khắc phục các lỗi này mà **chưa chỉnh sửa bất kỳ tệp nào trong `src/`**:

- **Ánh sáng & Ngược sáng (M3, `285` khung):**
  - Baseline `src/main.js` cục bộ (`96×54` kéo méo): **`34.39%`** độ chính xác (`135/135` báo giả ngược sáng). Khi chỉ sửa tỉ lệ `90×160`: `32.98%` và phát sinh **`280/285`** nhãn `city_depth` giả trong nhà.
  - Baseline nhánh `origin/feat/core-camera-and-algorithms` (`lighting.js`, `backlitDiff >= 35`): **`15.44%`** (`maxDelta = 0` khi truyền `subjectBoxNorm`); `sceneSegmenter.js` nhận nhầm **`285/285` (`100%`)** trần nhà trắng thành trời xanh (`day`).
  - **Bản mẫu hiệu chuẩn M3 (Iteration 2):** **`98.95%`** (`147 TP / 0 FP / 135 TN / 3 FN`, F1 `0.9899`) cho **cả `full` lẫn `lite`**; **`100.00%`** (`139/0/131/0`) khi bỏ đoạn đi vào/ra; **`96.84%`** ngay cả khi không có landmarks (`noLandmarksFallback`); độ trễ **`0.537 ms/khung`** (p50 `0.508 ms`, p95 **`0.678 ms`**, nhanh hơn `~3×` ngân sách `2.0 ms`); **`27/27` unit & regression test đạt**.
- **Tư thế Tay/Chân, Che khuất & `frameScale` (M4, `570` lượt đánh giá = `285 × 2` model, `568` khung bắt được):**
  - `presence_gated_min` (`inFrame && p >= 0.35 ? min(v, p) : 0`): cắt rò rỉ chân ngoài khung từ **`317 → 69`** (phần còn lại sát mép `1.00 < y <= 1.02` có `p >= 0.35`) và giảm ảo giác trong khung `p` thấp từ **`10 → 0`** (không mất khớp tốt nào).
  - NMS chống nhân bản chính mình (raw `numPoses=2` trên `5482_lite`): dập sạch **`4/4`** bản trùng (0 bóng phản chiếu sàn gạch), đã bổ sung lọc ghost-torso (`effectiveVis >= minPostureJointVisibility`) và bù `aspectRatio` cho 16:9.
  - Mô hình chân 2 đoạn `hip_knee_foot_ref` (`filtered_foot_priority`, xếp hạng theo `effectiveVis = min(v, p)`): **`96.07%`** dùng `foot_index`/`heel` thay cổ chân (`0` điểm ảo ngoài khung/`p` thấp, độ rung trung vị `1.61°`, `|∠ref - ∠ankle|` med `5.87°`).
  - Chuẩn hóa `knee_height_diff` theo `avg_thigh_length`: bất biến tỉ lệ zoom, tách biệt đứng thường vs nhấc gối **`34.22×`**.
  - `fallbackRule` cánh tay sau lưng (`5483 t=31.5–35.5s`): `elbow_angle` sụp loạn `3.0–99.5°` trong khi `upper_arm_angle` ổn định `76.5–96.2°`.
  - Xuất **8 mẫu dáng nháp (`status: "draft"`, `cameraAngleGroup: ["eye"]`)**: **`0` lỗi out-of-envelope trên `FULL` (8/8 dáng khóa `100%`, `hands_behind_head` `2/2`)**, đạt **`8/8`** `validateUnifiedPoseCatalog` (tương thích ngược **`8/8`** dáng cũ; *lưu ý: `validatePoseConfig` gốc chưa sửa từ chối `8/8` dáng nháp do `rules[]`*) và **`25/25` unit & regression test đạt**.
- **Gộp cấu hình đề xuất:** `config.lighting_pose.proposal.json` gồm **`491` leaf keys** (`322` gốc giữ nguyên `0` sửa/`0` xóa + `110` M3 + `59` M4, **`0` xung đột**; `validateConfig` gốc = `valid: true`).

### Những điểm đã khắc phục sau Vòng Kiểm chứng 1 (M5b → Iteration 2)

| Nguồn phát hiện | Vấn đề gốc | Cách khắc phục trong Iteration 2 |
|---|---|---|
| `challenger_1` #1, `reviewer_1` #1 | Đọc tràn `midY1` / rò rỉ bộ đệm `bufLuma` trên ảnh `1×1` | Kẹp `midY0`, `midY1` trong `[0, height]`, chặn `midBgCnt === 0`, kiểm `!Number.isFinite(p)` trả `0` + regression test `1×1` cold/warm |
| `challenger_1` #2 | Mép phơi sáng **`+0.15..+0.20 EV`** (`8/135` FPs) chưa được đo/báo cáo | Bổ sung sweep mịn `0.05 EV` vào `m3_evaluate_prototype.mjs` → `metrics_summary.json` và ghi nhận trung thực ở §4.2 & §9 |
| `challenger_1` #3 | `isRearFacing` sai hoàn toàn (`0/135` recall `5483`, `4` FP `5482`) | Đánh dấu `isRearFacingCalibrated: false` (đã xác nhận `eyeSpan/earSpan` cũng chồng lấp `0.405–0.495`) & cảnh báo cấm gate Path B trong Prompt 1 |
| `challenger_1` #4 | `backlitDiff >= 35` dù `isBacklit: false` (`5483 #0, #134`, `S04c`, `BlueSky_IV`) | Lưu tương phản thô ở `backlitDiagnostics.rawBacklitDiff` / `rawStopDiffVsFace`; ép `backlitDiff < backlitDiffWarn` khi `isBacklit === false` (`0` vi phạm) |
| `challenger_1` #7, `reviewer_1` #3–#5, `auditor_1` B | Guard `0.5×100`, `{}` config, thiếu `faceSkinPercentile`, RGB `>255`, thiếu `upperBodyBoxNorm`, `v/p` mặc định `1`, tên `faceSkinP75Luma` | Kiểm số nguyên `width/height >= 1`, `validateLightingConfig` (ném `TypeError`), kẹp RGB `[0,255]`, trả `upperBodyBoxNorm: null`, fail-close `v/p → 0`, đổi tên `faceSkinPercentileLuma` |
| `reviewer_2` #2, `challenger_1` #7, `reviewer_1` #4 | Lệch enum `side-left`/`side-right` vs `left`/`right` | M3 phát chuẩn `left`/`right` (không còn `side-left`/`side-right`); đồng bộ mô tả `even → ["even"]` trong `schema_unification.md` |
| `reviewer_2` #1, `challenger_2` #3 | `"right_knee"` lọt vào `seg-right-arm.occludedJoints`; làm tròn gần gây `9` OOE (`hands_behind_head` `0/2`) | Lọc khớp tay theo `ARM_JOINT_NAMES`; dùng `rawMin`/`rawMax` + `floor`/`ceil` → `0` OOE toàn bộ `8/8` dáng `FULL`, `hands_behind_head` `2/2` |
| `reviewer_2` #3 | Nói quá tương thích ngược `validatePoseConfig` gốc | Đính chính rõ `validatePoseConfig` gốc từ chối `8/8` dáng nháp; bổ sung ghi chú nâng cấp `schemas.js` trước trong Prompt 2 |
| `challenger_2` #1–#2, #4–#9, `auditor_1` A/C, `reviewer_1` #2 | `NaN` fail-open, `mirrorX` lật ngược dấu, `foot_ref` dùng raw `v`, ghost-torso & 16:9 NMS, 9 mẫu validator lọt, `unsigned` mất dấu, hằng trọng số/multiplier/default ngầm, `shin_tangle` & `_prevCrossState` & bypass cờ occlusion & `chinPitchRatio / ar` | Fail-close `0` + kiểm finite `v/p`; `mirrorX: true` lật `x→1-x`; xếp hạng `foot_ref` theo `effectiveVis`; siết NMS (`minPostureVis` + `distAspect`); siết validator 9 ca; `unsigned: boolean` tường minh; đưa `postureWeights.*` (+9) và `legCrossing` multipliers (+2) vào config; gắn `swapResetJumpMax`; bỏ default chuỗi ngầm; reset `persistCount` & `_prevCrossState`; siết `occlusionAllowed`; sửa `chinPitchRatio` |
| `reviewer_2` #4–#5 | Thiếu ghi chú khóa dư/trùng, thiếu chi tiết `#62/#115` & `city_depth: 2` & `building_corner`, thiếu enum `worker.py`, thiếu deny-list Prompt 1/2, lộ Drive ID & sandbox path | Cập nhật đầy đủ trong §2, §4.2, §6, §8, §9, §11, §13 và `metrics_summary.json` (ẩn Drive ID cá nhân & đường dẫn conversation ID) |

---

## 2. Phạm vi & Dữ liệu nguồn

### 2.1. Hai video chính (tìm thấy tại gốc Google Drive `Drive của tôi`, KHÔNG phải trong `Dữ l`)

| Tệp | Drive File ID | Dung lượng | Thời lượng / Khung | Nhãn thực tế | Thiết bị / Định dạng |
|---|---|---:|---:|---|---|
| **`IMG_5482.MOV`** | *(đã ẩn cho repo `PUBLIC` — lưu ở handoff cục bộ)* | `88,052,189` B (~84.0 MiB) | `74.837s` / `2,245` khung | **Ngược sáng (`backlit`)** | iPhone 16e (`27.3.1`), HEVC Main 10, DV 8.4 HLG BT.2020 |
| **`IMG_5483.MOV`** | *(đã ẩn cho repo `PUBLIC` — lưu ở handoff cục bộ)* | `78,028,674` B (~74.4 MiB) | `67.403s` / `2,022` khung | **Xuôi sáng (`frontlit`)** | iPhone 16e (`27.3.1`), HEVC Main 10, DV 8.4 HLG BT.2020 |

- **Xoay & chuyển màu (PyAV 19.0.2, máy ảo không có `ffmpeg`/`ffprobe`):** Cả 2 video lưu dạng coded `1920×1080` kèm ma trận hiển thị **xoay `90° CW`** (`tkhd` `a=0,b=1,c=-1,d=0,tx=1080,ty=0`) → khung dọc **`1080×1920` không lật gương** (đã xác nhận bằng đồng hồ tay trái và chữ `SENKO` trên quạt).
- **Công thức chuyển HLG → SDR (trích ở `2 FPS`: `150` + `135` = `285` khung):**
  1. `BT.2020 NCL` 10-bit limited (`Y10`, `U10`, `V10`) → `R'G'B'`
  2. Nghịch đảo OETF HLG (`ARIB STD-B67`: `a=0.17883277`, `b=0.28466892`, `c=0.55991073`)
  3. OOTF `gamma=1.2` chuẩn hóa **`ref_white=0.35`** *(mức BT.2408 `0.203` làm cháy tủ bếp trắng & da mặt tới `21–27%`; nâng lên `0.35` giảm `clip245` còn `0.956%` ở `5482` và `0.138%` ở `5483`)*
  4. Ma trận gam màu `BT.2020 → BT.709` linear → hạ độ phân giải box (`540×960`, `90×160`, `96×54`)
  5. Nén vùng sáng C¹ Reinhard shoulder (`knee=0.60`) → `sRGB OETF` 8-bit.
  *(Lưu ý: đây là SDR proxy không đọc metadata động Dolby Vision RPU; ngưỡng ánh sáng được kiểm tra thêm bằng độ lệch EV tương đối và nhiễu phơi sáng tổng hợp.)*
- **Thống kê khung trích:** `5482` `meanSrgbLuma=149.77` (`124.68–167.36`), `5483` `meanSrgbLuma=186.56` (`122.09–193.93`).

### 2.2. Ghi chú riêng về thư mục `Dữ l` *(Drive Folder ID đã ẩn cho repo `PUBLIC`)*
- Trong `Dữ l` hiện có **18 tệp PNG, 0 thư mục con, 0 video**.
- Có **7 ảnh** (`IMG_5463, 5464, 5466, 5467, 5470, 5473, 5474.PNG`) có `modifiedTime` trong cửa sổ `2026-12-29T05:15:xxZ` (trùng thời điểm tải 2 video; danh sách File ID cá nhân giữ ở handoff cục bộ, không đưa lên repo `PUBLIC`).
- 11 ảnh còn lại có `modifiedTime` `2026-12-27T13:xxZ` (`IMG_5461, 5462, 5465, 5468, 5469, 5471, 5472, 5475, 5476, 5477, 5478`).
- **Chính sách bắt buộc:** **`perception_only_no_aesthetic_layout`** — ảnh chụp ngẫu nhiên trong `Dữ l` chỉ dùng kiểm thử nhận diện Tầng 2 (trời/nước/mặt trời/trần nhà/người), **TUYỆT ĐỐI KHÔNG** dùng huấn luyện thẩm mỹ bố cục hay tạo quy tắc tạo dáng.

---

## 3. Phân tích M2 — MediaPipe Pose WASM `lite` vs `full`

Chạy bằng `@mediapipe/tasks-vision@1.5.0` (CPU delegate SwiftShader, `runningMode: "VIDEO"`, tách riêng instance mỗi video, tổng `39.2s`). Hash `.task` ghi nhận đầy đủ trong `metrics_summary.json`.

| Lần chạy | Kích thước | `numPoses` | Bắt được | Đa người (`>=2`) | Độ trễ mean / p50 / p95 / min / max (ms) |
|---|---|---:|---:|---:|---|
| **`5482_lite`** (ngược sáng) | `180×320` | `2` | `148/150` (`98.67%`) | **`4`** | `64.32 / 60.3 / 74.46 / 44.7 / 517.6` |
| **`5483_lite`** (xuôi sáng) | `180×320` | `2` | `135/135` (`100%`) | `0` | `52.11 / 49.8 / 54.19 / 46.3 / 332` |
| **`5482_full`** (ngược sáng) | `540×960` | `1` | `150/150` (`100%`) | `0` | `50.19 / 49.2 / 52.58 / 45.2 / 185.3` |
| **`5483_full`** (xuôi sáng) | `540×960` | `1` | `135/135` (`100%`) | `0` | `51.51 / 49.5 / 52.86 / 44.9 / 310.1` |

*(Lưu ý: `5482_lite` chậm hơn `5482_full` do `lite` chạy `numPoses: 2` để dò bóng phản chiếu còn `full` chạy `numPoses: 1` — không phải so sánh tốc độ thuần giữa 2 model.)*

### Độ tin cậy khớp (`meanV / p10V / <0.40 / meanP`) — Ngược sáng làm sụt mạnh khớp dưới
| Nhóm khớp | `5482_lite` | `5483_lite` | `5482_full` | `5483_full` |
|---|---|---|---|---|
| `elbows` | `0.835 / 0.244 / 11.5% / 0.985` | `0.879 / 0.624 / 6.7% / 0.994` | `0.852 / 0.657 / 2.7% / 0.984` | `0.910 / 0.789 / 0.0% / 0.996` |
| `wrists` | `0.771 / 0.184 / 15.2% / 0.965` | `0.839 / 0.395 / 10.0% / 0.986` | `0.775 / 0.478 / 4.0% / 0.968` | `0.850 / 0.643 / 1.9% / 0.989` |
| `knees` | `0.824 / 0.285 / 11.8% / 0.940` | `0.913 / 0.757 / 1.5% / 0.969` | `0.839 / 0.504 / 6.7% / 0.945` | `0.924 / 0.800 / 0.0% / 0.979` |
| `ankles` | `0.824 / 0.404 / 9.8% / 0.894` | `0.881 / 0.650 / 1.5% / 0.882` | `0.824 / 0.481 / 6.0% / 0.899` | `0.883 / 0.779 / 0.0% / 0.890` |
| `heels` | `0.766 / 0.345 / 12.2% / 0.889` | `0.694 / 0.498 / 7.0% / 0.869` | `0.791 / 0.507 / 6.0% / 0.892` | `0.741 / 0.623 / 0.0% / 0.870` |
| `foot_index` | `0.779 / 0.385 / 10.1% / 0.882` | `0.832 / 0.456 / 8.1% / 0.837` | `0.783 / 0.506 / 7.0% / 0.874` | `0.838 / 0.692 / 0.0% / 0.823` |

### Lượt thắng `foot_ref` thô theo `v` cao nhất (`foot_index` vs `heel` vs `ankle`)
- `5482_lite`: `33 / 55 / 208` (`296` chân — **29.7%** ngoài cổ chân)
- `5482_full`: `39 / 50 / 211` (`300` chân — **29.7%** ngoài cổ chân)
- `5483_lite`: `22 / 8 / 240` (`270` chân — **11.1%** ngoài cổ chân)
- `5483_full`: `20 / 15 / 235` (`270` chân — **13.0%** ngoài cổ chân)

### 4 phát hiện trực quan quan trọng từ contact sheet scratch
1. **Nhân bản chính mình, 0 bóng phản chiếu sàn:** Cả 4 khung `personCount = 2` ở `5482_lite` (`#21 t=10.5s`, `#22 t=11.0s`, `#147 t=73.5s`, `#148 t=74.0s`) là khung xương **trùng đè lên chính chủ thể**. Riêng `#147/#148` có chân ảo kéo xuống `y = 2.30–2.47`.
2. **Ảo giác cổ chân ngoài khung (`y > 1.0`, `v` cao giả, `p` sụp):** Ở `5483_full`, `t=1.0s` (`half_body`) trả `la=(y=1.296, v=0.83, p=0.01)` và `t=45.0s` trả `la=(y=1.090, v=0.74, p=0.02)`, `ra=(y=1.085, v=0.70, p=0.03)`.
3. **`LITE` sụp gối bước cầu thang (`5482 t=60.0s`):** `LITE` kéo sụp đầu gối đang nhấc cao xuống dưới, trong khi **`FULL` giữ đúng góc ~90°** và bắt chuẩn `L:FI(0.96)`.
4. **`FULL` xoắn mắt cá khi vắt chân sát (`5483 t=63.0s`):** Khi hai chân bắt chéo sát nhau, ngay cả `FULL` cũng xoắn đoạn cẳng chân–cổ chân.

---

## 4. Kết quả M3 — Ánh sáng, Ngược sáng & Trần nhà trắng

### 4.1. So sánh Baseline vs Bản mẫu hiệu chuẩn M3 (`5482` = dương tính `150`, `5483` = âm tính `135`)

| Hệ thống / Chế độ | Tập | n | TP | FP | TN | FN | Acc | Prec | Rec | F1 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Local `src/main.js` (`96×54` stretch) | All | 285 | 98 | **135** | **0** | 52 | **0.3439** | 0.4206 | 0.6533 | 0.5117 |
| Local `src/main.js` (`90×160` portrait) | All | 285 | 94 | **135** | **0** | 56 | **0.3298** | 0.4105 | 0.6267 | 0.4960 |
| Remote `lighting.js` (`backlitDiff >= 35`, no box) | All | 285 | 12 | **103** | 32 | **138** | **0.1544** | 0.1043 | 0.0800 | 0.0906 |
| Remote `lighting.js` (`backlitDiff >= 35`, `full` box) | All | 285 | 12 | **103** | 32 | **138** | **0.1544** | 0.1043 | 0.0800 | 0.0906 |
| Remote `lighting.js` (`backlitDiff >= 70`, no box) | All | 285 | 1 | 0 | 135 | 149 | 0.4772 | 1.0000 | 0.0067 | 0.0132 |
| **M3 hiệu chuẩn (`full` landmarks)** | **All** | **285** | **147** | **0** | **135** | **3** | **0.9895** | **1.0000** | **0.9800** | **0.9899** |
| **M3 hiệu chuẩn (`lite` landmarks)** | **All** | **285** | **147** | **0** | **135** | **3** | **0.9895** | **1.0000** | **0.9800** | **0.9899** |
| M3 hiệu chuẩn (`noLandmarksFallback`) | All | 285 | 143 | 2 | 133 | 7 | 0.9684 | 0.9862 | 0.9533 | 0.9695 |
| **M3 hiệu chuẩn (`full` / `lite`)** | **Bỏ walk-in/out** | **270** | **139** | **0** | **131** | **0** | **1.0000** | **1.0000** | **1.0000** | **1.0000** |
| M3 hiệu chuẩn (`noLandmarksFallback`) | Bỏ walk-in/out | 270 | 139 | 1 | 130 | 0 | 0.9963 | 0.9929 | 1.0000 | 0.9964 |

- **3 lỗi duy nhất (`#147, #148, #149` của `5482`, `t=73.5–74.5s`):** Đã kiểm tra ảnh trực quan — người dùng bước sát và **xoay máy ~90° về phía cửa phòng ngủ màu be để tắt quay**, hoàn toàn **không còn cửa sổ ngược sáng** trong khung.
- **Bằng chứng lỗi gốc ở baseline:**
  - `remote` `lighting.js`: `maxDeltaLiteBoxesVsNoBoxes = 0`, `maxDeltaFullBoxesVsNoBoxes = 0` (`subjectBoxNorm` không ảnh hưởng `backlitDiff`).
  - `local` `90×160` portrait: sửa tỉ lệ khung mà không chặn trần nhà làm phát sinh **`280/285`** nhãn `city_depth` giả (`145/150` ở `5482`, `135/135` ở `5483`).
  - `remote` `sceneSegmenter.js`: phân loại nhầm **`285/285` (`100%`)** khung trong nhà thành **`skyType = "day"`** ở cả `pitchDeg = 0` và `10` (`5482` `skyRatio` mean `0.511`, `5483` mean `0.711`).

### 4.2. Kiểm chứng chéo thời gian, Độ nhạy phơi sáng mịn & Hiệu năng M3
- **Leave-half-out CV (`full` & `lite` giống hệt nhau):**
  - Nửa đầu (`n=142`): `75/0/67/0` → **Acc `1.0000`, F1 `1.0000`**.
  - Nửa sau (`n=143`): `72/0/68/3` → **Acc `0.9790`, F1 `0.9796`**.
- **Độ tách biệt liên tục (`full`, All `285`):**
  - `stopDiffRingP90VsTopBg`: AUC **`0.9870`**, Cohen's d **`4.002`**, `5482 p10 - 5483 p90 = +0.474 EV` (`+0.561 EV` / AUC `1.0000` khi bỏ walk-in/out).
  - `stopDiffRingP90VsFace`: AUC **`0.9724`**, Cohen's d **`2.960`**, `5482 p10 - 5483 p90 = +0.546 EV`.
  - `backlitDiff` *(sau khi áp bất biến `< 35` khi `isBacklit === false`)*: AUC **`0.9868`**, Cohen's d **`5.034`**, `5482` mean **`111.589`** vs `5483` mean **`3.686`** (`max = 34.999`, `0` vi phạm ở cả `full` và `noLandmarksFallback`!).
- **Nhiễu phơi sáng tổng hợp (`285` khung):**

| Nhiễu | `full` (TP/FP/TN/FN — Acc / F1) | `lite` (Acc / F1) | `noLandmarks` (Acc / F1) |
|---|---|---|---|
| Gốc (`0 EV`) | `147/0/135/3` — `0.9895 / 0.9899` | `0.9895 / 0.9899` | `0.9684 / 0.9695` |
| `-0.5 EV` (`×0.7071` lin) | `146/0/135/4` — `0.9860 / 0.9865` | `0.9895 / 0.9899` | `0.9474 / 0.9481` |
| **`+0.5 EV` (`×1.4142` lin)** | `144/5/130/6` — **`0.9614 / 0.9632`** | `0.9579 / 0.9597` | `0.9439 / 0.9444` |
| `-20` luma sRGB | `147/0/135/3` — `0.9895 / 0.9899` | `0.9895 / 0.9899` | `0.9719 / 0.9730` |
| **`+20` luma sRGB** | `145/5/130/5` — **`0.9649 / 0.9667`** | `0.9614 / 0.9632` | `0.9649 / 0.9660` |

- **Sweep mịn phơi sáng `+0.00..+0.40 EV` (`step 0.05 EV`, lưu tại `metrics_summary.json → fineExposureSweep_plus0_to_0_40`):**

| Mức bù sáng | `5483_full` FP | `full` Acc (`285`) | `lite` Acc (`285`) |
|---|---:|---:|---:|
| `+0.00 / +0.05 / +0.10 EV` | `0` | `0.9895` | `0.9895` |
| **`+0.15 EV`** | **`3`** (`#114, #115, #121`) | `0.9789` | `0.9789` |
| **`+0.20 EV` (đỉnh vách)** | **`8`** (`#62..#66, #114, #115, #121`) | **`0.9614`** | **`0.9579`** |
| **`+0.25 EV`** | **`7`** (`#62..#66, #114, #115`) | `0.9579` | `0.9509` |
| `+0.30 EV` | `6` | `0.9614` | `0.9544` |
| `+0.35 / +0.40 EV` | `5` | `0.9614` | `0.9544 / 0.9579` |

- **Khoảng dư `ceilingNearClipLuma (244)` trên `5483_full` (`0 EV`):** Khung sát nhất tổng thể là `#1` (`t=0.5s`, `ceilRef=236.26`, gap **`7.74`**, `evFace=0.372`); trong nhóm `evFace >= 1.5`, sát nhất là **`#118` (`ceilRef=234.78`, gap `9.22`, `evFace=1.805`)**. Vì khoảng dư chỉ `~9.22` luma, dao động AE tự nhiên `+0.15..+0.20 EV` đã đủ mở Path B.
- **Nguyên nhân gốc 5 FP ở `+0.5 EV` / `+20 luma` (đã tách chính xác theo `reviewer_2` Finding 5.1):** **3 khung (`#63, #64, #65`, `face=36..44`)** là **tóc đen sau gáy khi quay lưng**; **2 khung (`#62`, `face=129` và `#115`, `face=126`)** là **mặt sáng hơn** bị đẩy vào Path B khi trần nhà chạm `ceilingNearClipLuma (244)`. Riêng ở `+0.15..+0.25 EV`, `#114 (t=57.0s)` là tư thế **cúi đầu xuống** (cũng làm mặt sẫm đi).
- **Trần nhà, IMU, `lightingTags` chuẩn & tốc độ:** `5482_full`: `ceilingSuspect=150/150`, `horizonPolicy: imu_primary=150`, `indoor+backlit_art: 146`, `lightingTags` chuẩn (`backlight+top-left: 134, backlight+top-right: 7, backlight: 6, left: 3`). `5483_full`: `ceilingSuspect=133/135`, `horizonPolicy: imu_primary=133 / imu_cross_check_visual=2` — 2 khung close-up **`#0, #134`** không thấy trần nên bị gắn **`sceneCandidates: ["city_depth"]`** (`city_depth: 2`), `lightingTags` chuẩn (`front: 89, left: 21, even: 18, right: 5, right+top-right: 2` — **`0` tag `side-left`/`side-right`**). Tốc độ (`1,425` lần gọi `90×160`): mean **`0.537 ms`**, p50 **`0.508 ms`**, p95 **`0.678 ms`**, max `10.176 ms` (so với `local 96×54`: `0.2973 ms`).
- **Tương thích `lighting.test.js:124` (chế độ `food`):** Test gốc kiểm tra `withDish.backlitDiff === base.backlitDiff`. Khi hợp nhất vào `core/src/layer2/lighting.js`, phải giữ hành vi cũ cho `food` mode hoặc tách trường mới để không làm đỏ test có sẵn.

---

## 5. Kết quả M4 — Tay/Chân, Che khuất, `hip_knee_foot_ref`, `frameScale` & `jointCut`

### 5.1. Tái hiện lỗi baseline (`remote_ref/core` trên `570` lượt = `568` khung bắt được)

| Lỗi tái hiện | `5482_lite` | `5482_full` | `5483_lite` | `5483_full` | Tổng |
|---|---:|---:|---:|---:|---:|
| Khung có khớp ngoài khung (`x,y ∉ [0,1]`) | 18 (190 pts) | 19 (175 pts) | 44 (181 pts) | 47 (172 pts) | **128** |
| Khớp ngoài khung có `v>=0.5` & `p<0.5` (`<0.3` / `<0.1`) | 10 (9 / 6) | 11 (10 / 10) | 16 (15 / 9) | 23 (18 / 15) | **60 (52 / 40)** |
| Chân ngoài khung có `v>=0.5` (trong đó `p<0.5`) | 10 (7) | 12 (11) | 41 (15) | 47 (23) | **110 (56)** |
| `half_body`/`close_up` bị phạt `clippedJoints` chân | 15 | 15 | 32 | 36 | **98** |
| `full_body` giả dù đầu gối/cổ chân `p=0.00` | **3** (`#0,#1,#149`) | 0 | 0 | 0 | **3** |
| Đa người trùng chính mình (raw → `fusePersonDetections`) | **4 → 0** | 0 → 0 | 0 → 0 | 0 → 0 | **4 → 0** |
| Bẫy mất cổ tay (`elV>=0.5 && wrV<0.5`) | 19 | 14 | 8 | 8 | **49** (`54` eff) |
| Bẫy `PoseGuidanceEngine` (khuỷu unavailable / triggeredFail) | 54 / 17 | 30 / 14 | 31 / 8 | 8 / 8 | **123 / 47** |
| Lỗi ankle-only dù `heel`/`foot_index >= 0.5` | 12 chân/12f | 8 chân/8f | 1 chân/1f | 0 | **21 chân/21f** |
| Bắt chéo `(lh.x-rh.x)*(la.x-ra.x) < -0.002` | 2 | 0 | 19 | 23 | **44** |

### 5.2. Cải tiến đã kiểm chứng (từ `metrics_summary.json`)
- **Lọc `effectiveVis` (`presence_gated_min`):** Chặn rò rỉ chân ngoài khung `317 → 69` (đều trong biên `1.00 < y <= 1.02` có `p >= 0.35`), ảo giác trong khung `p` thấp `10 → 0`, rơi mất khớp thật **`0/0`**.
- **NMS raw-`v` clamped-box + `torsoRatio < 0.85` (bù `aspectRatio` + `minPostureVis`):** Gộp sạch **`4/4`** bản trùng `5482_lite` (`#21 IoU 0.566`, `#22 0.844`, `#147 0.889`, `#148 0.632`), chặn ghost-torso và tránh gộp giả 16:9.
- **Miễn phạt chân & `jointCut` đầu gối:**
  - `5482_lite`: `close_up=3` (sửa `#0,#1,#149`), `half_body=15`, `full_body=130`, `exemptedLegFrames=15`, `upperBodyNonExemptLegClip=0`, `falseFullBodyOof=0`, `kneeCutCount=10`.
  - `5482_full`: `close_up=0`, `half_body=17`, `full_body=133`, `exemptedLegFrames=11`, `upperBodyNonExemptLegClip=0`, `falseFullBodyOof=0`, `kneeCutCount=7`.
  - `5483_lite`: `close_up=2`, `half_body=23`, `full_body=110`, `exemptedLegFrames=25`, `upperBodyNonExemptLegClip=0`, `falseFullBodyOof=1` (`#94 t=47.0s`, vẫn bắt `kneeCut`), `kneeCutCount=17`.
  - `5483_full`: `close_up=2`, `half_body=27`, `full_body=106`, `exemptedLegFrames=29`, `upperBodyNonExemptLegClip=0`, `falseFullBodyOof=0`, `kneeCutCount=17`.
- **So sánh 4 chính sách `foot_ref` (`1,136` lượt chân trên `568` khung — `filtered_foot_priority` đã sửa xếp hạng theo `effectiveVis`):**

| Chính sách | Thắng (`FI / H / A / none`) | Bao phủ | Tỉ lệ ngoài cổ chân | Lọt OOF/`p` thấp | `\|∠ref - ∠ankle\|` med / p95 | Jitter `\|Δdeg\|` med / p95 |
|---|---|---:|---:|---:|---:|---:|
| `ankle_only` | `0 / 0 / 1072 / 64` | 94.37% | 0.00% | **95** | `—` | `1.59° / 24.08°` |
| `highest_v_raw` | `105 / 108 / 875 / 48` | 95.77% | 19.58% | **96** | `4.75° / 23.19°` | `1.80° / 25.67°` |
| `filtered_highest_v` | `103 / 104 / 786 / 143` | 87.41% | 20.85% | **0** | `4.76° / 23.20°` | `1.63° / 25.84°` |
| **`filtered_foot_priority`** *(mặc định, `effVis`)* | **`621 / 333 / 39 / 143`** | **87.41%** | **96.07%** | **0** | **`5.87° / 21.97°`** | **`1.61° / 26.06°`** |

  *(Jitter theo bộ: `5482_full` `0.92° / 18.48°`, `5483_full` `1.23° / 20.62°`, `5483_lite` `2.00° / 16.70°`, `5482_lite` `3.19° / 149.80°` bị kéo bởi 18 lần đảo trái/phải. Riêng `5483_full #130 right`: sau khi đổi sang `effectiveVis`, `right_ankle` (`eff=0.928`) thắng đúng trước `right_foot_index` (`eff=0.590`).)*
- **Chuẩn hóa `knee_height_diff` (`FULL` reference: đứng thường `n=194` vs nhấc gối `n=12`):**

| Mẫu số | Đứng thường med / CV / `r(bodyH)` | Nhấc gối med / CV / `r(bodyH)` | Tỉ số Nhấc / Thường |
|---|---|---|---|
| `frame_height` | `0.0039 / 0.8445 / +0.0716` | `0.1331 / 0.1988 / +0.3666` | `34.13×` *(hỏng khi zoom 2.5×)* |
| `torso_height` | `0.0254 / 0.8129 / -0.0104` | `0.8409 / 0.1979 / -0.4344` | `33.11×` |
| **`avg_thigh_length`** *(chọn)* | **`0.0338 / 0.8100 / -0.0257`** | **`1.1565 / 0.1933 / -0.3802`** | **`34.22×`** *(bất biến zoom)* |

- **Kiểm chứng trung thực tay vắt sau đầu (`5482_full`, `n=285`, dương tính `t=8.5s, 9.0s`):**
  - Chỉ `v < 0.50`: **`TP=0, FP=3, TN=280, FN=2`** (MediaPipe vẫn giữ `v=0.73–0.76, p=1.00`).
  - Hình học thuần: `TP=2, FP=3, TN=280, FN=0`.
  - Hình học + `z` sau tai: `TP=1, FP=0, TN=283, FN=1` (bắt được `t=8.5s`, **trượt `t=9.0s`** vì dấu `z` đảo chỉ sau `0.5s`!).
  - **Quyết định:** Tắt mặc định **`enableBehindHeadHeuristic: false`**, dùng khai báo `occlusionAllowed: true`, `occludedJoints: ["left_wrist", "right_wrist"]` và `fallbackRule: "left/right_upper_arm_angle"` trong `poses.config.json`.
- **Phân biệt vắt chân thật vs đảo trái/phải (`legStatusCounts` trực tiếp từ `metrics_summary.json`):**
  - `5483_full` (`135`): `normal=91`, `crossed_legs_pending=5`, **`crossed_legs_authentic=18`**, `lr_swap_suspected=3`, `shin_tangle_suspected=1`, `insufficient_data=17`.
  - `5483_lite` (`135`): `normal=93`, `crossed_legs_pending=4`, **`crossed_legs_authentic=15`**, `lr_swap_suspected=5`, `shin_tangle_suspected=0`, `insufficient_data=18`.
  - `5482_full` (`150`): `normal=130`, `crossed_legs_pending=1`, `crossed_legs_authentic=0`, **`lr_swap_suspected=1`**, `shin_tangle_suspected=0`, `insufficient_data=18`.
  - `5482_lite` (`148`): `normal=94`, `crossed_legs_pending=1`, `crossed_legs_authentic=0`, **`lr_swap_suspected=18`**, **`shin_tangle_suspected=2`** (`#21 t=10.5s`, `#64 t=32.0s` — xóa sạch state cũ sau khung `insufficient_data` nên `#21` lộ đúng lỗi co/giãn cẳng chân), `insufficient_data=33`.

### 5.3. 8 mẫu dáng nháp (`poses.calibration_draft.json`, `status: "draft"`, `cameraAngleGroup: ["eye"]`)

Toàn bộ `knee_height_diff` và góc được lấy biên `floor`/`ceil` từ giá trị thực `rawMin`/`rawMax` → **`0` out-of-envelope trên `8/8` dáng `FULL` (`50/50` lượt khung đều khóa `isPoseLocked: true`)**.

| ID mẫu dáng | Cửa sổ `FULL` (`n` / locked / OOE) | Biên độ chính (`knee_height_diff` = khoảng draft `floor..ceil`) |
|---|---|---|
| `draft_hands_behind_head_01` | `5482 t=8.5–9.0s` (`2 / 2 / 0`) | `upper_arm=[108..136 / 114..134]°`, `elbow=[47..63 / 44..57]°`, `khd=[0.017..0.023]` |
| `draft_hands_behind_back_01` | `5482 t=25.5–27.0s` (`4 / 4 / 0`) | `upper_arm=[24..37 / 25..39]°`, `elbow=[90..108 / 96..113]°`, `khd=[0.017..0.028]` |
| `draft_side_profile_occluded_01` | `5482 t=34.0–36.0s` (`5 / 5 / 0`) | `shoulder_yaw=[75..90]°`, `l_upper_arm=[68..90]°` *(bỏ `right_knee` khỏi `seg-right-arm.occludedJoints` → còn `["right_elbow","right_wrist"]`)* |
| `draft_crossed_arms_front_01` | `5483 t=54.0–56.0s` (`5 / 5 / 0`) | `r_elbow=[90..119]°`, `l_elbow=[127..180]°`, `khd=[0.022..0.054]`, `r_lower=[15..28]°` |
| `draft_rear_facing_occluded_01` | `5483 t=31.5–35.5s` (`9 / 9 / 0`) | `elbow` sụp `[0..87 / 0..105]°` vs fallback `upper_arm` steady `[74..97 / 71..102]°`, `khd=[0.013..0.041]` |
| `draft_raised_knee_step_01` | `5482 t=58.5–60.0s` (`4 / 4 / 0`) | `l_thigh=[54..96]°`, `r_thigh=[0..9]°`, `khd=[0.862..1.307]`, `head_tilt=[1..24]°` (có dấu) |
| `draft_side_kick_lunge_01` | `5482 t=56.0–57.5s` (`4 / 4 / 0`) | `r_thigh=[59..106]°`, `l_thigh=[0..12]°`, `khd=[0.894..1.466]`, `r_lower=[-68..21]°` |
| `draft_crossed_legs_01` | `5483 t=51–56, 57.5–60s` (`17 / 17 / 0`) | `l/r_thigh=[0..17 / 0..12]°`, `khd=[0.01..0.108]`, `l/r_lower=[-28..8 / -3..32]°` |

---

## 6. Kiểm tra gộp cấu hình & Kiểm toán khóa dư/trùng

- **`config.lighting_pose.proposal.json`:** gộp `remote_ref/core/public/config.json` (`322` leaf keys) + M3 (`+110`: `lighting +100`, `geometry +4`, `sceneSegmentation +6`) + M4 (`+59`: `subjects +20` gồm `postureWeights.*`, `pose +36` gồm `flipMagnitudeMultiplier` & `ankleJumpMultiplier`, `scoring +3`) = **`491` leaf keys** (`0` khóa gốc bị sửa, `0` xóa, `0` xung đột, `0` trùng giữa M3 & M4; `validateConfig` gốc = `valid: true`).
- **Kiểm toán khóa tham chiếu (Iteration 2):**
  - `lighting.backlitFallbackCenterMaxLuma` (`115`): **ĐANG DÙNG** trong nhánh `fallback_grid` không trần. Không được xóa!
  - `pose.legCrossing.swapResetJumpMax` (`0.35`): **ĐÃ GẮN HOẠT ĐỘNG** trong `detectCrossedAndSwap` (reset `persistCrossed` khi `midHipJump >= 0.35`).
  - `lighting.backlitFallbackClipMinPct` (`1`): **0 tham chiếu** trong `sim_code/` (có thể dọn gọn khi chuyển sang `src/`).
  - `sceneSegmentation.indoorCeilingTopRatio` (`0.22`): **0 tham chiếu** trong `sim_code/` (dành cho `sceneSegmenter.js`; M3 dùng `lighting.ceilingBandRatio`).
  - **Khóa trùng lặp cần gom khi tích hợp:** `sceneSegmentation.indoorCeiling*` trùng `lighting.ceiling*`, và `scoring.portrait.jointCutPenaltyPerJoint` trùng `modes.portrait.jointCutPenaltyPerJoint`.
  - Các khóa khai báo Layer 4/5 chưa mô phỏng trong scratch: `pose.renderStates.*` (4 khóa), `scoring.portrait.*` (3 khóa).
- **Kết quả unit & regression test scratch (Iteration 2):** `m3_lighting.test.mjs`: **`27/27 pass`** (`475.44 ms`); `m4_pose.test.mjs`: **`25/25 pass`** (`153.12 ms`).

---

## 7. Giải thích thuật ngữ "Máy A / Máy B" (3 cách dùng khác nhau)

| Nguồn | Máy A | Máy B |
|---|---|---|
| **`Spec_001` v0.4** | Laptop dev thứ nhất | Laptop dev thứ hai (quy trình Git/PR 2 máy) |
| **`Spec_002` Addendum** | Ứng dụng camera realtime trên trình duyệt / điện thoại | PC Windows **RTX 5060 Ti** chạy Discord Bot + `yt-dlp` + `faster-whisper` + `ffmpeg` + Ollama (`worker.py`) |
| **Skill `drive-perception-calibration`** | Nhánh/ranh giới **Perception** (`feat/core-camera-and-algorithms`: `public/config.json`, `src/contracts/schemas.js`, `src/layer2..layer4`, `tests/*`) | Nhánh/ranh giới **UI/Pose/Training** (`feat/ui-ux-svg-and-training`: `src/layer5..6/*`, `src/style.css`, `index.html`, `public/poses.config.json`, `public/assets/poses/*`, `training/*`) |

---

## 8. Danh sách lỗi & lệch schema trong `machine-b-worker/worker.py` (từ audit M1 §1.10)

### Lệch schema (`lines 143–157`)
- `lightingTags` (`worker.py:147`): dùng `front|side-left|side-right|top|backlight|soft|hard|night` — cần đổi `side-left`→`left`, `side-right`→`right` cho khớp `lightDirection` (`left|right|top|center|even|backlight|front`).
- `cameraAngle` (`worker.py:148`): dùng `low|eye_level|high|top_down|null` — cần ánh xạ `eye_level`→`eye`, `top_down`→`high`, `null`→`eye` sang `cameraAngleGroup` (`eye|low|high`).
- `framing` (`worker.py:149`): dùng `full_body|half_body|close_up|wide_scene|null` — cần tách `wide_scene` ra khỏi `frameScale` (`full_body|half_body|close_up`) sang `shotFraming`.
- `sceneTags` thiếu nhãn `unknown`.
- Prompt thiếu hoàn toàn: `frameScale`, `postureBase`, `cameraMode`, `cameraAngleGroup`, `occlusionAllowed`, `occludedJoints`, `segments[]` (`fallbackRule`, `fallbackRange`, `legModel: "hip_knee_foot_ref"`, `unsigned`), biên độ theo nhóm góc máy.

### Lỗi vận hành
- **`line 42`:** `URL_REGEX` chỉ nhận `facebook.com` / `fb.watch`.
- **`line 106`:** `-vsync vfr` đã lỗi thời (đổi sang `-fps_mode vfr`).
- **`lines 116–132`:** Fallback `fps=0.5` không xóa `frame_*.jpg` cũ khi pass trước sinh `1–3` khung; `scale=960:-2` thiếu tone-map HDR→SDR.
- **`line 178`:** `json.loads(content)` thô, không bóc markdown fence và không kiểm tra schema.
- **`line 179` vs `line 189`:** `analyzedAt` dùng UTC ISO nhưng tên tệp dùng giờ cục bộ `datetime.now()`.
- **`lines 192–200`:** `GIT_AUTO_PUSH=true` tự push thẳng lên nhánh hiện tại (vi phạm quy tắc không push trực tiếp lên `main` ở PR #1).
- **`lines 248–253`:** `processed_ids.add(msg_id)` chạy cả khi tải/xử lý URL bị lỗi exception.
- **`line 274`:** `os.system("shutdown /s /t 10")` chỉ chạy trên Windows.

---

## 9. Các điểm giới hạn / giả định & Cảnh báo tổng quát hóa (`challenger_1` & `challenger_2`)

1. **Một căn hộ duy nhất & 6 lỗi tổng quát hóa đã đo bằng phép thử tổng hợp (`challenger_1`):**
   - **Vách phơi sáng `+0.15..+0.20 EV`:** Trần nhà `5483` chỉ cách `ceilingNearClipLuma (244)` **`9.22` luma** (nhóm `evFace >= 1.5`; tổng thể min `7.74` ở `#1`). Bù `+0.20 EV` gây đỉnh **`8/135` FPs**.
   - **Trời u ám trắng ngoài trời (`S06a/b/c`):** Biển/tuyết dưới trời mây trắng xám (`sat ~0.013`) bị nhận nhầm `ceilingSuspect=true`, `suppressCeilingAsSky=true`, `sceneCandidates: ["indoor","minimal_wall"]`, `horizonPolicy: "imu_primary"`.
   - **Trần nhà vàng đèn tungsten (`S07a/b/c`, `sat=0.217..0.415 > 0.17`):** Trượt `ceilingSuspect=false`; khi có cửa sổ ngược sáng phát nhầm **`sceneCandidates: ["backlit_art","outdoor"]`** và `imu_cross_check_visual`!
   - **Da sẫm màu (Fitzpatrick V–VI):** Báo giả ngược sáng cả trong nhà (`S01b/c/d`, `bDiff=92..139`) lẫn ngoài trời **nền trời xanh xuôi sáng** (`BlueSky_DarkSkin_VI`, `faceP50=57`, `bDiff=112.48`).
   - **Da sáng ngược sáng (`S02b`):** Trượt âm tính giả khi mặt `149 > 145` (`backlitMaxDarkFaceLuma`).
   - **Đèn cửa sổ xiên `45°` phía trước (`S03a/c`):** Báo giả `backlight` thay vì `left`.
   - **Cửa chạng vạng (`S04c`, nền `150 < 160`):** Báo sót `isBacklit: false` (`evFace=5.061 EV`; nay `backlitDiff` đã được kẹp `< 35` và giữ `rawBacklitDiff=161.963`).
   - **Đèn điểm nhỏ sát sau đầu (`S08a/c/d`):** `haloOverTopPct` được tính (`9.4–17.6%`) nhưng **chưa** được đưa vào điều kiện `pathA` → dễ trượt đèn treo café nhỏ sau đầu.
2. **`isRearFacing` trong M3 CHƯA HIỆU CHUẨN (`isRearFacingCalibrated: false`):** Ngưỡng tuyệt đối `eyeSpan <= 0.015` đạt `0/135` recall trên `5483 #63–#65` và báo giả `4` khung `5482` (`#9,#89,#92,#93`); tỉ lệ `eyeSpan/earSpan` cũng chồng lấp (`0.405–0.495`). **Tuyệt đối không dùng để chặn Path B.**
3. **HLG→SDR proxy:** Nguồn là iPhone DV 8.4 HLG BT.2020 chuyển không có metadata động RPU; luồng `getUserMedia` trên Safari thực tế là SDR BT.709 auto-exposure.
4. **Tần số `2 FPS` & mẫu nhỏ:** Chưa bắt được chuyển động `< 0.5s`; các dáng như `hands_behind_head` (`2f`) và `raised_knee_step` (`4f`) mới ở mức **`draft`**, cần quay thêm người/lặp lại trước khi lên `approved`.
5. **Chỉ có góc ngang mắt (`cameraAngleGroup: ["eye"]`):** Chưa có dữ liệu góc thấp (`low`) hoặc cao (`high`).
6. **Độ lệch góc `foot_index` vs `ankle`:** Trung vị `5.87°` (p95 `21.97°`), tuyệt đối không trộn lẫn ngưỡng `ankle` với rule `foot_ref`.
7. **Bất ổn `LITE` khi ngược sáng:** `5482_lite` bị `18` lần đảo trái/phải, `2` `shin_tangle` và sụp gối ở `t=60s`.
8. **Không đối xứng `numPoses`:** `lite` (`numPoses=2`) vs `full` (`numPoses=1`) khi đo tốc độ M2.
9. **Tay vắt sau đầu chưa tự phát hiện ở runtime:** `v` giữ `0.73–0.76` và `z` đảo dấu nên phải khai báo metadata `poses.config.json`.
10. **`detectCrossedAndSwap` vẫn dùng cổ chân (`la/ra`):** Khi cổ chân bị che nhưng `foot_index`/`heel` rõ, hàm trả `insufficient_data` (có ghi chú rõ trong code chờ video ground truth mới).
11. **Thang `knee_height_diff`:** Đã đổi từ `frame_height` (như ví dụ `Spec_002` §3.4) sang `avg_thigh_length` (`0.862..1.307` khi nhấc gối).
12. **Khóa dư/trùng trong proposal config:** Xem §6 (`backlitFallbackClipMinPct`, `indoorCeilingTopRatio`, `indoorCeiling*` vs `ceiling*`, `jointCutPenaltyPerJoint`).

---

## 10. Các quyết định cần người dùng xác nhận trước khi sửa `src/` (`AGENTS.md` Rules 1–4, 7)

1. **Chiến lược nhánh Git:** Repo đang có `main` (`897a862`) cùng các thay đổi Việc 7 chưa commit, chuỗi PR #1–#6 đang `OPEN` (`feat/core-camera-and-algorithms`), và nhánh `feat/ui-ux-svg-and-training` chưa có PR. Cần chốt tích hợp M3/M4 lên nhánh nào trước khi đụng `src/`.
2. **Tương thích `food` mode & cổng chặn FP phơi sáng `+0.15..+0.50 EV`:** Xác nhận cách tách `backlitDiff` (giữ test `lighting.test.js:124` ở `food` mode) và hướng nhận diện quay lưng/cúi đầu + đa tông da/ngoài trời/tungsten trước khi chốt ngưỡng sản xuất.
3. **Chọn model `lite` vs `full` trên iPhone:** Có chấp nhận tải `pose_landmarker_full.task` (~9.4 MB) khi có GPU delegate trên điện thoại để tránh 18 lần đảo trái/phải khi ngược sáng, hay giữ `lite` (~5.8 MB) kèm lọc `lr_swap_suspected`?
4. **Dữ liệu quay bổ sung:** Có quay thêm góc `low` / `high`, ngoài trời trời mây, phòng đèn vàng tungsten, nhiều tông da, đèn nhỏ sau đầu, và giữ mỗi dáng 3–5 giây không?
5. **Sửa `worker.py`:** Có ưu tiên sửa schema/lỗi vận hành ở nhánh riêng cho worker RTX 5060 Ti không?
6. **Vệ sinh `.gitignore`:** Có thêm `__pycache__/`, `*.zip`, `.agents/` vào `.gitignore` không?
7. **7 ảnh PNG mới sửa trong `Dữ l`:** Có muốn chạy kiểm thử `perception_only_no_aesthetic_layout` cho 7 tệp `modifiedTime` `2026-12-29T05:15:xxZ` sau khi hợp nhất PR #6 không?

---

## 11. Gợi ý giao việc cho OpenCode cục bộ (`Nemotron 3 Ultra 550B A55B`)

Việc triển khai code trực tiếp, chạy `npm test && npm run build` và sửa `worker.py` nên giao cho **OpenCode chạy cục bộ** để **tiết kiệm token Antigravity** và thao tác trực tiếp trên git repo local của bạn. Dán nguyên từng prompt dưới đây khi đã chốt nhánh:

### Prompt 1 — Áp dụng hiệu chuẩn M3 + M4 (Ranh giới Perception / Máy A)
```text
Làm việc tại repo ai-photography-director, CHỈ trên nhánh `feat/core-camera-and-algorithms`.
Ràng buộc bắt buộc:
- KHÔNG push thẳng lên `main`, KHÔNG tự merge PR #1–#6.
- CHỈ sửa các tệp ranh giới perception: `public/config.json`, `src/contracts/schemas.js`, `src/layer2/*`, `src/layer3/*`, `src/layer4/*`, `tests/*.test.js`. TUYỆT ĐỐI KHÔNG chạm `src/layer5/*`, `src/layer6/*`, `src/style.css`, `index.html`, `public/poses.config.json`, `public/ui.config.json`, `public/assets/poses/*`, `public/sw.js`, `public/manifest.webmanifest`, `public/icon-*.png`, `training/*`.
- Tuân thủ chính sách `perception_only_no_aesthetic_layout` (không dùng ảnh `Dữ l` để học thẩm mỹ bố cục).
- Đọc `docs/calibration-5482-5483/config.lighting_pose.proposal.json`, `schema_unification.md`, `metrics_summary.json` (KHÔNG thêm thư viện mới, KHÔNG viết cứng ngưỡng trong code).
- Việc cần làm:
  1. Gộp các khóa mới vào `public/config.json` (GIỮ `lighting.backlitFallbackCenterMaxLuma` và `pose.legCrossing.swapResetJumpMax`; cân nhắc dọn `lighting.backlitFallbackClipMinPct`, thống nhất `indoorCeiling*` vs `ceiling*` và `jointCutPenaltyPerJoint`, wire hoặc dọn `sceneSegmentation.indoorCeilingTopRatio`; GIỮ `subjects.postureWeights.*` và `pose.legCrossing.{flipMagnitudeMultiplier,ankleJumpMultiplier}`).
  2. Tích hợp logic M3 đã sửa lỗi: `analysisTargetArea=14400` giữ tỉ lệ, kiểm `width/height` nguyên `>=1`, validate đủ `lightingConfig` (`TypeError` khi `{}`/thiếu khóa), kẹp RGB `[0,255]`, `timestampMs` epoch ms, fail-close `v/p → 0` + `upperBodyBoxNorm: null`, phát `lightingTags` chuẩn `left`/`right` (không dùng `side-left`/`side-right`), đổi tên `faceSkinPercentileLuma`, ép `backlitDiff < backlitDiffWarn` khi `isBacklit === false` (giữ `rawBacklitDiff`), guard `midY0/midY1/midBgCnt === 0`, `ceilingSuspect` chặn `sceneSegmenter`, `horizonPolicy: "imu_primary"` cho `indoor` (thêm `building_corner` cho `imu_cross_check_visual`), giữ nguyên `backlitDiff` cũ trong `food` mode để pass `tests/lighting.test.js:124`. **KHÔNG** dùng `derivePoseBoxes().isRearFacing` để chặn Path B (`isRearFacingCalibrated: false`).
  3. Tích hợp logic M4 đã sửa lỗi: giữ raw `{x,y,z,v,p}` chưa clamp nội bộ, fail-close `NaN`/missing `v/p → 0` (kể cả `selectFootRef`), bắt buộc truyền `visibilityMode`/`footRef.policy`/`kneeHeightDiff.normMethod`, `mirrorX: true` lật `x→1-x` trước khi tính góc, `presence_gated_min`, clamped-box NMS (`minPostureVis` + `aspectRatio`), miễn phạt chân trên `close_up`/`half_body`, `kneeCut`, `filtered_foot_priority` xếp hạng theo `effectiveVis`, `knee_height_diff` theo `avg_thigh_length`, sửa `chinPitchRatio` chia `shoulderWidth`, `unsigned: boolean` tường minh, wire `swapResetJumpMax`, reset `persistCount` trên `shin_tangle` & `_prevCrossState` trên khung rỗng, tuân thủ nghiêm `occlusionAllowed` / `allowFallbackOnDeclaredOcclusion`, `enableBehindHeadHeuristic: false`, và **nâng cấp `validateUnifiedPoseConfig` / `validateUnifiedPoseCatalog`** (chặn `viewBox !== "0 0 1000 1000"`, `segments[]` rỗng, trùng `seg.id`/`pose.id`, rule/joint lạ, sai `rangesByAngleGroup`/`fallbackRangesByAngleGroup`).
  4. Bổ sung unit/regression tests và chạy kiểm chứng: `npm test && npm run build`.
```

### Prompt 2 — Cập nhật `poses.config.json` & `#seg-legs` nét đứt (Ranh giới UI/Pose / Máy B)
```text
Làm việc tại repo ai-photography-director, CHỈ trên nhánh `feat/ui-ux-svg-and-training`.
Ràng buộc bắt buộc:
- **THỨ TỰ BẮT BUỘC:** Chỉ commit segment chỉ có `rules[]` vào `public/poses.config.json` **SAU KHI** `feat/core-camera-and-algorithms` đã nâng cấp `src/contracts/schemas.js` sang `validateUnifiedPoseConfig` (vì `validatePoseConfig` gốc từ chối `8/8` dáng nháp có `rules[]`).
- KHÔNG push thẳng lên `main`, KHÔNG tự merge PR #1–#6.
- CHỈ sửa các tệp ranh giới UI/Pose: `public/poses.config.json`, `public/ui.config.json`, `public/assets/poses/*`, `src/layer5/*`, `src/layer6/*` (không chạm `src/layer1/*`, `src/layer2..layer4`, `src/main.js`, `public/config.json`, `src/contracts/schemas.js`, `tests/*`).
- Tuân thủ chính sách `perception_only_no_aesthetic_layout`.
- Đọc `docs/calibration-5482-5483/poses.calibration_draft.json` và `schema_unification.md`.
- Việc cần làm:
  1. Bổ sung các trường tùy chọn tương thích ngược (`status: "draft"`, `occlusionAllowed`, `occludedJoints`, `sceneTags`, `lightingTags`, `rules[]`, `fallbackRule`, `unsigned`, `rangesByAngleGroup`, `legModel: "hip_knee_foot_ref"`) — giữ nguyên 8 dáng hiện có, đảm bảo không có khớp chân (`right_knee`) trong `seg-right-arm.occludedJoints`, và giữ 5 ID SVG `#seg-torso/#seg-left-arm/#seg-right-arm/#seg-head/#seg-legs` không `<text>`.
  2. Cập nhật `src/layer5/canvasRenderer.js` hỗ trợ `segmentRenderStates` (`visible`, `fallback`, `dashed_occluded`, `hidden`) cho tay/chân bị che khuất (vẽ nét đứt mờ `stroke-dasharray`, không tự bịa vị trí).
  3. Kiểm chứng: `npm test && npm run build`.
```

### Prompt 3 — Sửa schema & lỗi vận hành `machine-b-worker/worker.py`
```text
Làm việc tại repo ai-photography-director, tạo nhánh riêng `fix/worker-py-schema-alignment` (KHÔNG sửa nhánh `main`, KHÔNG push `main`, KHÔNG tự merge PR #1–#6).
- CHỈ sửa `machine-b-worker/worker.py` (không chạm `src/`, `public/`, `docs/Spec_*`).
- Tuân thủ chính sách `perception_only_no_aesthetic_layout`.
- Đọc mục 7 trong `docs/calibration-5482-5483/schema_unification.md` và mục 8 trong `README_REPORT_VI.md`.
- Việc cần làm:
  1. Cập nhật prompt JSON `qwen2.5vl:7b`: thêm `frameScale`, `cameraAngleGroup`, `postureBase`, `cameraMode`, `occlusionAllowed`, `occludedJoints`, `segments[]` (`fallbackRule`, `fallbackRange`, `legModel: "hip_knee_foot_ref"`, `unsigned`), chuẩn hóa `lightingTags` (`side-left`→`left`, `side-right`→`right`), thêm `unknown` vào `sceneTags`, tách `wide_scene` sang `shotFraming`, luôn đặt `status: "draft"`.
  2. Sửa các lỗi dòng 42 (`URL_REGEX`), 106 (`-fps_mode vfr`), 116–132 (xóa `frame_*.jpg` cũ trước fallback), 178 (bóc fence & validate JSON), 189 (UTC ISO thống nhất với `analyzedAt`), 192–200 (chặn auto-push vào `main`), 248–253 (chỉ thêm `processed_ids` khi thành công), 274 (guard hệ điều hành cho lệnh `shutdown`).
  3. Chạy kiểm tra cú pháp Python + unit test nhỏ cho hàm parse/validate JSON, và nếu repo có Node test: `npm test && npm run build`.
```

---

## 12. Checklist kiểm tra trên điện thoại thật (iPhone 16e Safari — `AGENTS.md` Rule 1)

Khi bạn tích hợp xong các thay đổi vào `src/` (bước sau):
- [ ] Mở bằng HTTPS trên Safari iOS (iPhone 16e), quay lưng vào cửa sổ ban công (ngược sáng) → app báo `isBacklit: true`, `lightDirection: "backlight"`, không nhầm trần nhà trắng thành trời xanh.
- [ ] Quay mặt về phía ban công (xuôi sáng, có trần trắng + áo tối) → `isBacklit: false`, `backlitDiff < 35`, `lightDirection: "front"` hoặc `"left"/"right"`, đường chân trời giữ theo IMU (`imu_primary`).
- [ ] Cắt khung ngang ngực/đùi (`half_body`) → không báo lỗi chân ngoài khung; khi cắt ngay đầu gối thì cảnh báo `jointCut`.
- [ ] Đưa chân sát mép dưới (không thấy rõ cổ chân nhưng thấy mũi/gót chân) → đoạn cẳng chân bám `foot_ref` ổn định theo `effectiveVis`, không giật ảo xuống `y > 1.0`.
- [ ] Giơ tay vắt sau đầu / quay lưng che cổ tay → segment tay chuyển sang `fallback` (`upper_arm_angle`) hoặc nét đứt `dashed_occluded`, không khóa chết `isPoseLocked`.
- [ ] Thử camera trước (`mirrorX: true`) với cả ảnh đã lật lẫn chỉ lật CSS → xác nhận quy ước `mirrorX` không đảo dấu góc nghiêng đầu/cẳng chân.
- [ ] Đo FPS thực tế & độ trễ phân tích ánh sáng trên Safari (kỳ vọng ánh sáng `< 2 ms`/frame trên canvas `90×160`).

---

## 13. Lệnh kiểm chứng độc lập (chỉ đọc)

```bash
# 1. Xác nhận gói deliverable không chứa ảnh/video
find docs/calibration-5482-5483 -type f | sort

# 2. Xác nhận cấu hình hợp nhất 491 leaf keys & JSON hợp lệ
node -e 'const fs=require("fs");const w=o=>o&&typeof o==="object"&&!Array.isArray(o)?Object.values(o).reduce((a,v)=>a+w(v),0):1;console.log("config leaves:",w(JSON.parse(fs.readFileSync("docs/calibration-5482-5483/config.lighting_pose.proposal.json","utf8"))),"poses:",JSON.parse(fs.readFileSync("docs/calibration-5482-5483/poses.calibration_draft.json","utf8")).poses.length);'

# 3. Xác nhận 5 tệp gốc repo không bị thay đổi (so với metrics_summary.json -> repoBaselineSha256)
git status -s
sha256sum src/main.js STATUS.md docs/Spec_002_Scene_Lighting_and_MachineB_Addendum.md machine-b-worker/worker.py machine-b-worker.zip

# 4. Chạy lại unit test scratch (nếu thư mục scratch còn tồn tại; đặt SCRATCH trỏ tới thư mục tạm)
node --test --test-reporter=spec "$SCRATCH/sim_code/m3_lighting.test.mjs"
node --test --test-reporter=spec "$SCRATCH/sim_code/m4_pose.test.mjs"
```
