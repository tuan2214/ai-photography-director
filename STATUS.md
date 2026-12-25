# Trạng thái dự án (Tầng 1)

Cập nhật lần cuối: `2026-12-25`

| Bước | Nội dung | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| Việc 1 | Tạo dự án Vite với JavaScript thuần, không framework | **Đã xong** | Chưa kiểm tra trên máy Windows cục bộ |
| Việc 2 | Đưa lên Cloudflare Pages để có HTTPS | **Đã xong** | https://ai-photography-director.pages.dev |
| Việc 3 | Màn hình đầu có nút "Bắt đầu", xin quyền camera & cảm biến | **Đã xong** | Chờ kiểm tra trên Safari iPhone |
| Việc 4 | Hiện camera sau lên thẻ `video`, thêm `canvas` trong suốt phía trên | **Đã xong** | Chờ kiểm tra trên laptop / iPhone |
| Việc 5 | Xin độ phân giải cao nhất, hiện mức thực tế ở bảng gỡ lỗi | **Đã xong** | Chờ kiểm tra trên iPhone |
| Việc 6 | Đọc cảm biến nghiêng (IMU), vẽ đường chân trời xanh khi thẳng | **Đã xong** | Chờ kiểm tra trên iPhone |
| Việc 7 | Vòng lặp khung hình: vẽ mỗi khung, phân tích nặng 5–10 lần/giây | **Đã xong** | Nhánh `feat/frame-loop-viec-7` (5 lần/giây, ưu tiên mát máy) |
| Việc 8 | Tệp cấu hình, đổi tỉ lệ khung, zoom số dự phòng, lật cam sau/trước | **Đã xong** | Nhánh `feat/config-aspect-zoom-flip-viec-8` |
| Việc 9 | PWA: manifest, service worker cache, báo "có bản mới" | **Đã xong** | Nhánh `feat/pwa-and-capture-viec-9-10` |
| Việc 10 | Chụp & lưu ảnh (iPhone Share / Android ImageCapture), giữ độ phân giải gốc | **Đã xong** | Nhánh `feat/pwa-and-capture-viec-9-10` (Hoàn thành Tầng 1!) |

> **Lưu ý:** Chưa viết code tính năng nào. Chỉ chuẩn bị khung dự án và tài liệu phối hợp giữa 2 máy.
