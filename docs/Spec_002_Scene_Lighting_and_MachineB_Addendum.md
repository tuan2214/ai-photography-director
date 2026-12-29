# Bổ sung Đặc tả — Nhận diện bối cảnh, hướng ánh sáng & Worker Máy B (RTX 5060 Ti)

Tài liệu bổ sung cho `Spec_001_AI_Photography_Director_v0.4_Master.docx`.

---

## 1. Mục tiêu
1. **Nhận diện bối cảnh & hướng ánh sáng ngay trên camera (giống hướng Huawei AI Scene):**
   - Không chỉ báo vùng cháy sáng, app cần phân tích khung hình thu nhỏ (5–10 lần/giây) để biết:
     - **Hướng ánh sáng:** trái / phải / trên / giữa / đều / ngược sáng (`backlight`).
     - **Loại bối cảnh (`sceneType`):** `indoor`, `outdoor`, `forest`, `city_depth`, `building_corner`, `minimal_wall`, `backlit_art`, `unknown`.
   - Khi mở hộc chọn dáng (`poses.config.json`), app dựa vào `sceneType` và `lightingDirection` để **tự ưu tiên/lọc** các dáng, góc chụp và gợi ý sắp xếp bối cảnh phù hợp nhất.

2. **Tách riêng quy trình học video offline (Máy B — RTX 5060 Ti 8GB VRAM):**
   - Không dùng API cloud trả phí cho volume ~20 video/ngày.
   - Nhận link Facebook qua **Discord Bot** (hoạt động như hàng đợi bền vững kể cả khi máy ở nhà đang tắt).
   - Xử lý hoàn toàn local: `yt-dlp` → `faster-whisper` (nếu có lời) → `ffmpeg` (cắt keyframe) → `Ollama (qwen2.5vl:7b)` đọc cả ảnh mốc + lời thoại + chữ trên màn hình (OCR) → xuất bản nháp `.json` / `.md` → **xóa sạch video/ảnh tạm** → tự `git commit & push`.

---

## 2. Hợp đồng dữ liệu bổ sung (JSON)

### 2.1. Kết quả phân tích khung hình (`FrameAnalysis`, 5–10 lần/giây)
```json
{
  "timestampMs": 1735390000000,
  "avgLuma": 124,
  "brightestRegion": "top-right",
  "lightDirection": "right",
  "isBacklit": false,
  "greenRatio": 0.42,
  "edgeDensity": 0.18,
  "verticalEdgeRatio": 0.61,
  "sceneCandidates": ["forest", "outdoor"]
}
```
*Ghi chú:* Mọi ngưỡng phân loại phải đặt trong tệp cấu hình (`config.json`), không viết cứng trong code sau khi hoàn tất Việc 8.

### 2.2. Nhãn khớp "hộc chọn dáng" (`poses.config.json`)
```json
{
  "id": "forest_backlit_01",
  "name": "Ngược sáng khe nắng trong rừng",
  "sceneTags": ["forest", "backlit_art", "outdoor"],
  "lightingTags": ["backlight", "top-right", "top-left"],
  "layoutHint": "Đặt chủ thể lệch 1/3, để mảng sáng lọt sau vai và dùng tán cây tối làm khung hai bên.",
  "sourceVideo": "https://facebook.com/...",
  "status": "draft"
}
```

### 2.3. Quy tắc cân bằng đường chân trời theo bối cảnh
- **Trong nhà (`indoor`):** ưu tiên **cảm biến nghiêng vật lý (IMU)** làm thước cân bằng chính; không tự bám cạnh bàn/kệ tủ/viền tường làm đường chân trời.
- **Ngoài trời / cảnh thoáng (`outdoor`, `city_depth`, `forest`):** có thể đối chiếu thêm đường ngang/trục dọc từ ảnh với góc IMU; bỏ qua nếu lệch quá xa so với IMU.

---

## 3. Quy tắc chi tiết Tay & Chân (Che khuất, Cắt khung & 2 đoạn chân)

Đồng bộ với Hợp đồng JSON Mục 14 của `Spec_001_AI_Photography_Director_v0.4_Master.docx` (`frameScale`, `clippedJoints`, `landmarks2D` gồm `{x, y, v}`, `scores.jointCut`, phân đoạn SVG `#seg-left-arm`, `#seg-right-arm`, `#seg-legs`).

### 3.1. Cỡ khung & Cắt khớp (`frameScale` + `clippedJoints`)
- Dùng đúng 3 nhãn của `Spec_001`: `close_up`, `half_body` (chụp nửa trên / chỉ lấy tay), `full_body` (chụp cả chân).
- Khi `frameScale` là `half_body` hoặc `close_up`, các mốc chân nằm ngoài khung **không bị tính lỗi** (`clippedJoints` không phạt khi mẫu dáng chỉ yêu cầu nửa trên).
- Khi chụp dáng có chân (`full_body` hoặc dáng ngồi có chân): kiểm tra `jointCut` để **không cắt ngang ngay tại khớp đầu gối**.
- Mọi ngưỡng `visibility` (`v`) và dung sai góc đặt trong `config.json` & `poses.config.json`, không viết cứng trong code.

### 3.2. Tách chân làm đúng 2 đoạn (không phụ thuộc cổ chân)
Để xử lý các dáng cầu thang, bước chân, vắt chân chéo mà không bị mất/nhảy loạn điểm cổ chân:
- **Đoạn 1 — Đùi (`hip -> knee`):** đo góc đùi so với trục dọc thân (`left_thigh_angle`, `right_thigh_angle`), góc mở 2 đùi, và **độ chênh cao–thấp giữa 2 đầu gối** (`knee_height_diff`).
- **Đoạn 2 — Cẳng chân đến bàn chân (`knee -> foot_ref`):** không bắt buộc dùng riêng điểm cổ chân. Tầng 2 chọn mốc bàn chân rõ nhất theo thứ tự ưu tiên độ tin cậy `v` (vd: `foot_index` / `heel`, chỉ fallback `ankle` nếu là điểm duy nhất thấy rõ) để tính hướng đoạn dưới (`left_lower_leg_angle`, `right_lower_leg_angle`).
- **Hiển thị SVG (`#seg-legs`):** giữ tương thích tên ID `#seg-legs` của `Spec_001`; các khớp trong danh sách `occludedJoints` hoặc có `v` dưới ngưỡng thì **ẩn hoặc vẽ nét đứt mờ**, không tự bịa vị trí và không báo lỗi giả.

### 3.3. Xử lý cánh tay bị che khuất (vd: vắt tay ra sau đầu)
- Mỗi `segment` tay (`#seg-left-arm`, `#seg-right-arm`) tách rõ:
  - **Quy tắc chính** (khi thấy rõ vai–khuỷu–cổ tay): `left_elbow_angle` / `right_elbow_angle`.
  - **Quy tắc dự phòng khi bị che (`fallbackRule`):** khi cổ tay bị khuất (như vắt sau đầu, `v` thấp), chuyển sang chấm bằng khớp còn thấy rõ — **góc cánh tay trên** (`shoulder -> elbow`, vd: `left_upper_arm_angle` / `right_upper_arm_angle`) và vị trí khuỷu tay so với đầu/vai.
- Cho phép khai báo `occludedJoints` và `occlusionAllowed` ngay trong `poses.config.json` để Tầng 4b bỏ qua khớp bị che đúng chủ ý.

### 3.4. Chống lệch theo góc máy & Mở rộng mẫu JSON `poses.config.json`
Mỗi dáng học từ video nên lấy biên độ **min–max** theo nhóm góc máy (`cameraAngleGroup`: `eye | low | high`) thay vì 1 con số cứng duy nhất:
```json
{
  "id": "stairs_cross_leg_01",
  "svgFile": "/assets/poses/stairs_cross_leg_01.svg",
  "compatible": {
    "cameraMode": ["rear"],
    "frameScale": ["full_body"],
    "cameraAngleGroup": ["eye", "low"],
    "postureBase": ["sitting"]
  },
  "occlusionAllowed": true,
  "occludedJoints": ["right_wrist"],
  "segments": [
    {
      "id": "seg-left-arm",
      "priority": 2,
      "rule": "left_elbow_angle",
      "range": [55, 110],
      "fallbackRule": "left_upper_arm_angle",
      "fallbackRange": [110, 165],
      "occludedJoints": ["left_wrist"]
    },
    {
      "id": "seg-legs",
      "priority": 3,
      "rules": [
        { "rule": "left_thigh_angle", "range": [60, 110] },
        { "rule": "right_thigh_angle", "range": [45, 95] },
        { "rule": "knee_height_diff", "range": [0.06, 0.22] },
        { "rule": "left_lower_leg_angle", "range": [-25, 20] },
        { "rule": "right_lower_leg_angle", "range": [-15, 35] }
      ],
      "legModel": "hip_knee_foot_ref"
    }
  ],
  "status": "draft"
}
```
*Ghi chú:* Khung SVG vẫn tuân thủ `Spec_001` Mục 14.6 (`viewBox="0 0 1000 1000"`, nét đôi Double-Stroke, **không chứa thẻ `<text>`**).

---

## 4. Lộ trình triển khai tiếp theo
1. **Việc 7 (trong repo này):** Vòng lặp khung hình (`requestAnimationFrame` vẽ mượt mỗi khung) + vòng phân tích nhẹ 5–10 lần/giây trên canvas thu nhỏ + hiển thị thông số hướng sáng & đặc trưng bối cảnh ở bảng gỡ lỗi.
2. **Việc 8:** Chuyển toàn bộ ngưỡng tạm sang `config.json`, thêm đổi tỉ lệ khung, zoom số dự phòng, lật camera sau/trước.
3. **Đồng bộ Máy B (`machine-b-worker/worker.py`):** Cập nhật prompt `qwen2.5vl:7b` để xuất thêm `frameScale`, `occludedJoints`, chi tiết tay và 2 đoạn chân (`hip -> knee`, `knee -> foot_ref`).
4. **Bước mở rộng Hộc chọn dáng & Tầng 2–4b:** Đọc `poses.config.json` (khớp `sceneTags` / `lightingTags`), triển khai `foot_ref` + `fallbackRule` khi khớp tay/chân bị che.
5. **Máy B:** Giải nén `machine-b-worker.zip`, điền `.env`, chạy `setup.bat` 1 lần, thả `Chay_AI.bat` vào `shell:startup`.
