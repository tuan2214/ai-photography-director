# Hướng dẫn làm việc (AGENTS.md)

Tài liệu gốc duy nhất (SSOT): [Spec_001_AI_Photography_Director_v0.4_Master.docx](./docs/Spec_001_AI_Photography_Director_v0.4_Master.docx).
Trạng thái bàn giao phiên gần nhất: [SESSION_HANDOVER.md](./SESSION_HANDOVER.md).

## Quy tắc bắt buộc
1. **Chỉ làm đúng 1 việc nhỏ mỗi lần**, theo đúng thứ tự trong đặc tả. Xong thì dừng lại, nêu rõ đã đổi gì và cách kiểm tra trên điện thoại thật.
2. **Không tự làm sang việc hoặc tầng khác** khi chưa được yêu cầu.
3. **Không thêm thư viện ngoài đặc tả** (nếu cần phải hỏi trước và nêu rõ lý do).
4. **Không viết cứng ngưỡng/hằng số trong code** — mọi ngưỡng đặt trong tệp cấu hình (`config.json` & `poses.config.json`).
5. **Giao tiếp giữa các khối** (camera, phân tích, chấm điểm, sửa dáng, hiển thị) phải tuân thủ Hợp đồng JSON Schema ở Mục 14 của đặc tả.
6. **Chỉ sửa phần liên quan tới việc đang làm**, không viết lại cả tệp.
7. Nếu đặc tả có chỗ mơ hồ hoặc mâu thuẫn, hỏi lại thay vì tự đoán.

## Quy trình Git 2 máy (Mục 13.1)
- **Cấm push trực tiếp vào `main`.** Mọi thay đổi đi qua nhánh riêng (`feat/<ten-ngan>`, `fix/<ten-ngan>`, `docs/<ten-ngan>`) và Pull Request (PR).
- **Đồng bộ tuyến tính** trước khi mở PR và trước khi merge:
  ```bash
  git fetch origin && git rebase origin/main
  ```
- **Conventional Commits:** `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`.
- **Phân tách phạm vi module** để 2 máy không sửa chung một file lõi (xem bảng phân công trong [SESSION_HANDOVER.md](./SESSION_HANDOVER.md)).
- **Human-in-the-loop:** Mỗi PR ghi rõ 3 mục (*Thay đổi gì*, *Cách kiểm chứng*, *Rủi ro/ảnh hưởng*). Bắt buộc người còn lại review và test trên điện thoại thật trước khi merge.

## Tối ưu Token khi dùng Antigravity (Mục 13.2)
- Chỉ nạp đúng tệp, đoạn code, diff hoặc phần JSON Schema liên quan tới task hiện tại.
- Đọc [SESSION_HANDOVER.md](./SESSION_HANDOVER.md) và [STATUS.md](./STATUS.md) khi mở phiên mới; cập nhật ngắn gọn cuối phiên.
