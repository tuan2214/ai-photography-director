# Bàn giao phiên làm việc (SESSION_HANDOVER.md)

Cập nhật lần cuối: `2026-12-25`
Nhánh ổn định hiện tại: `main` (`897a862`)
Bản deploy HTTPS: https://ai-photography-director.pages.dev

## 1. Tiến độ hiện tại
- **Đã xong (trên `main`):** Việc 1 → Việc 6 (Tầng 1).
- **Góp ý mới từ người dùng về Việc 6 (đường chân trời):**
  - Cần chỉnh lại **thanh cân bằng kiểu Apple**: đỡ nhạy/đỡ giật hơn, gọn gàng không rối mắt (chỉ hiện rõ khi gần thẳng, có vùng trễ hysteresis để không nhấp nháy).
  - Tài liệu mẫu (2 video quay màn hình) nằm trong Google Drive: `https://drive.google.com/drive/folders/10XVtRrOV0oX8UsZl-_xEdsy2xF5f83oe`.
- **Tiếp theo:** Việc 7 (vòng lặp khung hình: vẽ 60 FPS, phân tích nặng 5–10 lần/giây) và song song chỉnh đường chân trời kiểu Apple.

## 2. Phân công 2 máy chạy Antigravity (theo Mục 13 — tránh đụng chung file)

| Hạng mục | Máy A (máy này — Cloud/Deploy) | Máy B (máy kia — Local/Windows) |
| --- | --- | --- |
| **Phạm vi chính** | Core camera (`src/camera/`), vòng lặp khung hình, build & deploy Cloudflare Pages | Giao diện & overlay (`src/ui/`), cấu hình (`config.json`, `poses.config.json`), SVG dáng mẫu |
| **Quy trình dữ liệu** | Tổng hợp luật từ transcript text, kiểm tra JSON Schema | Chạy Whisper cục bộ trên laptop để chép lời video (Mục 4.3), test webcam/iPhone |
| **Quy tắc Git** | Không push thẳng `main`; tạo nhánh `feat/...`, `fix/...`, `docs/...` và mở PR để máy kia review | Pull `main` trước khi làm; tạo nhánh riêng theo module được giao; review & test trên điện thoại thật trước khi merge |

## 3. Lưu ý tránh xung đột file
- Trước khi bắt đầu task mới, luôn chạy:
  ```bash
  git fetch origin && git rebase origin/main
  ```
- Mỗi PR chỉ giải quyết **1 mục tiêu nhỏ**, ghi rõ 3 mục: *Thay đổi gì*, *Cách kiểm chứng*, *Rủi ro/ảnh hưởng*.
- Chỉ merge vào `main` sau khi **người thật kiểm tra trên điện thoại thật** (Human-in-the-loop, Mục 13.1).
