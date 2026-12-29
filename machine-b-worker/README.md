# Máy B Worker (RTX 5060 Ti 8GB VRAM)

Gói chạy tự động miễn phí 100% để phân tích video Facebook gửi qua Discord (kể cả khi máy ở nhà đang tắt):
1. Nhận link Facebook từ kênh Discord riêng.
2. Tải tạm bằng `yt-dlp` (tự xóa sau khi xong, không tốn ổ cứng).
3. Bóc lời thoại bằng `faster-whisper` (nếu video không lời vẫn chạy bình thường).
4. Cắt keyframe bằng `ffmpeg`.
5. Đọc ảnh + lời thoại + chữ trên màn hình (OCR) bằng `Ollama (qwen2.5vl:7b)`.
6. Lưu bản nháp JSON vào `../learnings/` và tự `git commit & push`.

## Cách cài (1 lần duy nhất)
1. Giải nén `machine-b-worker.zip` vào trong thư mục repo trên máy RTX 5060 Ti.
2. Bấm đúp **`setup.bat`** (tự cài Python, ffmpeg, Ollama, thư viện Python và tải `qwen2.5vl:7b`).
3. Mở file `.env` vừa tạo, điền:
   - `DISCORD_TOKEN` (tạo tại Discord Developer Portal, bật **Message Content Intent**).
   - `DISCORD_CHANNEL_ID` (ID kênh riêng để bạn dán link).
4. Để bật máy là tự chạy: nhấn `Win + R` → gõ `shell:startup` → thả shortcut của **`Chay_AI.bat`** vào đó.
5. Khi muốn dừng: bấm **`Dung_AI.bat`** (hoặc đóng cửa sổ worker).
