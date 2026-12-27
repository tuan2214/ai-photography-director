# Training & Knowledge Extraction Pipeline (Máy B)

Thư mục này phục vụ 2 quy trình độc lập của Đặc tả v0.4:
1. **Mục 4.3 — Chép lời video bằng Whisper cục bộ → rút luật nạp vào `public/rules/video-rules.json`.**
2. **Mục 7.2 — Gom nhóm ánh sáng bằng CLIP + fine-tune mô hình thẩm mỹ nhẹ trên Google Colab → xuất ONNX cắm vào `src/layer6/onnxScorerAdapter.js`.**

> **Lưu ý hiện trạng máy B:** Đã có Python 3.13, GPU **NVIDIA GeForce RTX 4050 Laptop GPU** và Pillow (`PIL`). Để chạy Whisper cục bộ, bạn cần cài `ffmpeg` và `faster-whisper` (xem Bước 1 dưới đây).

---

## A. Quy trình Whisper cục bộ (Mục 4.3)

### Bước 1 — Cài công cụ trên Windows
```powershell
winget install Gyan.FFmpeg
pip install faster-whisper yt-dlp
```
*(Nếu muốn dùng bản gốc của OpenAI: `pip install openai-whisper torch`.)*

### Bước 2 — Chuẩn bị 5–10 video dạy chụp ảnh (ưu tiên nhánh Người)
- Đặt file `.mp4/.mov/.mkv/.mp3/.wav` vào `training/videos/` **HOẶC** copy `training/videos_list.example.txt` thành `training/videos_list.txt` rồi điền link YouTube/TikTok (mỗi dòng 1 link).

### Bước 3 — Chạy chép lời hàng loạt trên RTX 4050
```powershell
# Với thư mục file video cục bộ:
python training/transcribe_whisper.py --input training/videos --model medium --language vi

# Hoặc với file danh sách link (cần yt-dlp):
python training/transcribe_whisper.py --list training/videos_list.txt --model medium --language vi
```
Kết quả `.txt` và `.json` (có timestamp từng câu) được lưu trong `training/transcripts/`.

### Bước 4 — Rút luật & kiểm tra hợp đồng JSON Schema
1. Đưa các file trong `training/transcripts/*.txt` cho Antigravity kèm mẫu prompt trong `training/extract_rules_prompt.md`.
2. Lưu danh sách luật trích xuất được thành `training/candidate-rules.json`.
3. Kiểm tra & gộp an toàn vào `public/rules/video-rules.json` (tự động validate bằng `validateVideoRules` của Máy A):
```powershell
node training/merge_video_rules.mjs training/candidate-rules.json --dry-run
node training/merge_video_rules.mjs training/candidate-rules.json
npm test
```

---

## B. Quy trình CLIP gom nhóm ánh sáng & Fine-tune ONNX (Mục 7.2)

1. Mở **Google Colab** (GPU T4 miễn phí).
2. Tải lên `training/clip_lighting_colab.py` + file JSON xuất từ Blind Test (`blind-test-layer6-*.json` ở tab **3. Xuất JSON** trong app).
3. Chạy theo các giai đoạn trong script:
   - `cluster`: Dùng CLIP embedding + KMeans gom ảnh thành `k` nhóm ánh sáng (viền, ngược sáng, ánh sáng mềm...) và xuất contact-sheet để người dùng đặt tên.
   - `train`: Fine-tune MLP nhẹ từ cặp nhãn Blind Test (`train`/`test` tách biệt hoàn toàn).
   - `export`: Xuất file `scorer.onnx` để nạp vào `src/layer6/onnxScorerAdapter.js` (cắm qua `createDirectorCore({ scorerFn })`).
