# Hướng dẫn làm việc (AGENTS.md)

Tài liệu gốc duy nhất (SSOT): [Spec_001_AI_Photography_Director_v0.4_Master.docx](./docs/Spec_001_AI_Photography_Director_v0.4_Master.docx).

## Quy tắc bắt buộc
1. **Chỉ làm đúng 1 việc nhỏ mỗi lần**, theo đúng thứ tự trong đặc tả. Xong thì dừng lại, nêu rõ đã đổi gì và cách kiểm tra trên laptop/điện thoại thật.
2. **Không tự làm sang việc hoặc tầng khác** khi chưa được yêu cầu.
3. **Không thêm thư viện ngoài đặc tả** (nếu cần phải hỏi trước và nêu lý do).
4. **Không viết cứng ngưỡng/hằng số trong code** — mọi ngưỡng đặt trong tệp cấu hình (`config.json` & `poses.config.json`).
5. **Giao tiếp giữa các khối** (camera, phân tích, chấm điểm, sửa dáng, hiển thị) phải tuân thủ Hợp đồng JSON Schema ở Mục 14 của đặc tả.
6. **Chỉ sửa phần liên quan tới việc đang làm**, không viết lại cả tệp.
7. Nếu đặc tả có chỗ mơ hồ hoặc mâu thuẫn, hỏi lại thay vì tự đoán.

## Quy trình Git 2 máy
Trước khi bắt đầu làm trên bất kỳ máy nào:
```bash
git pull origin main
```
Làm từng việc trên nhánh riêng (hoặc cập nhật `STATUS.md` sau khi hoàn thành):
```bash
git checkout -b viec-XX-ten-ngan
# ... làm việc & kiểm tra ...
git add .
git commit -m "feat: hoan thanh Viec XX ..."
git push -u origin viec-XX-ten-ngan
```
Sau đó tạo Pull Request về `main` (hoặc merge khi máy còn lại đã xác nhận).

## Ghi chú cho Antigravity khi mở repo ở máy khác
- Đọc [STATUS.md](./STATUS.md) để biết đang ở bước nào.
- Đọc [docs/Spec_001_AI_Photography_Director_v0.4_Master.docx](./docs/Spec_001_AI_Photography_Director_v0.4_Master.docx) trước khi code.
- Không tự viết code trước khi người dùng xác nhận bắt đầu việc kế tiếp.
