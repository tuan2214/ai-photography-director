# Mẫu Prompt rút luật từ Transcript Whisper (Mục 4.3)

Hãy dán nội dung các tệp trong `training/transcripts/*.txt` (nhóm 5–10 video dạy chụp ảnh chân dung/bố cục) cùng prompt dưới đây:

---

```text
Bạn là kỹ sư dữ liệu cho AI Photography Director (Spec v0.4 Mục 4.3).
Hãy đọc các bản chép lời Whisper dưới đây và trích xuất CHỈ các luật chụp ảnh ĐO ĐƯỢC BẰNG 2D/IMU/ánh sáng (ưu tiên nhánh Người: headroom, cắt khớp, góc vai 3/4, độ nghiêng đầu, đặt chủ thể 1/3, ngược sáng, độ rung, góc máy).

Bắt buộc xuất JSON đúng chuẩn `validateVideoRules()` trong `src/contracts/schemas.js`:
{
  "version": "0.4.1",
  "rules": [
    {
      "id": "rule_snake_case_unique",
      "source": "Tên video + timestamp (vd: video_01 @ 01:42)",
      "category": "portrait | general | lighting | stability | landscape | food | stateLock",
      "metric": "Tên trường đo được (vd: headroomRatio, shoulderYawDeg, absHorizonDeg, backlitDiff...)",
      "condition": "<= | >= | == | between | near | near_any",
      "threshold": 0.1,
      "conflictFlag": false,
      "note": "Giải thích ngắn gọn bằng tiếng Việt"
    }
  ]
}

Quy tắc bắt buộc:
1. Không bịa luật không có trong transcript.
2. Nếu 2 video nói mâu thuẫn nhau về cùng một metric, đặt `"conflictFlag": true` và ghi rõ 2 quan điểm trong `note` để người dùng quyết định.
3. Không dùng các nhận xét thẩm mỹ mơ hồ không đo được (vd: "cười thật xinh", "thần thái tự nhiên").
```
