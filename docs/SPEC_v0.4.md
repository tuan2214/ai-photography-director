# ĐẶC TẢ KỸ THUẬT — AI PHOTOGRAPHY DIRECTOR (BẢN WEB PWA)

**Phiên bản 0.4 — Bản Hợp Nhất Hoàn Chỉnh (Master SSOT)**  
Tích hợp Lõi 6 tầng + Quy trình Git 2 người + Vẽ viền bo cong cố định 2D không chữ kiểu Huawei + Hợp đồng JSON Schema

> **Nguồn gốc:** Bản Markdown SSOT đồng bộ từ [`Spec_001_AI_Photography_Director_v0.4_Master.docx`](./Spec_001_AI_Photography_Director_v0.4_Master.docx) để làm nguồn đọc chuẩn duy nhất trong Git cho cả hai máy Antigravity (Mục 13.1).

## Thuộc tính tài liệu

| Thuộc tính | Thông tin chi tiết |
| --- | --- |
| **Phiên bản & Nguồn gốc** | v0.4 — Hợp nhất đầy đủ từ Bản gốc v0.1, Bản v0.2 (Git 2 người & bảo toàn 4K), Bản v0.3 (Sửa dáng 2D không chữ), Hợp đồng dữ liệu JSON Schema và Quy chuẩn SVG tĩnh kiểu Huawei. |
| **Mục đích sử dụng** | Tài liệu chuẩn duy nhất (Single Source of Truth) để nạp vào Antigravity và triển khai từng bước trên 2 máy phối hợp qua GitHub. |
| **Ngăn xếp công nghệ** | JavaScript thuần (Vanilla JS) + Vite + PWA + Cloudflare Pages (HTTPS, Edge Computing, Offline). Không dùng framework UI. |
| **Thiết bị mục tiêu** | Safari iPhone (ưu tiên kiểm thử iPhone 16e) và Chrome Android; hỗ trợ mở rộng nguồn camera ngoài qua USB-C (DJI/máy ảnh). |
| **Nguyên tắc cấu hình** | Mọi con số ngưỡng chỉ là điểm xuất phát, bắt buộc đặt trong tệp cấu hình (`config.json` & `poses.config.json`), chỉnh theo thực tế trên điện thoại. |

## Luật làm việc dành cho Antigravity

- Chỉ làm đúng một việc nhỏ mỗi lần, theo đúng thứ tự trong đặc tả. Xong thì dừng và nói rõ cách kiểm tra.
- Không tự làm sang việc hoặc tầng khác khi chưa được yêu cầu.
- Không thêm thư viện ngoài đặc tả. Cần thêm thì phải hỏi trước và nêu rõ lý do.
- Mọi ngưỡng, hằng số và cấu hình dáng mẫu đặt trong tệp cấu hình, tuyệt đối không viết cứng trong code.
- Mỗi khối (camera, phân tích, chấm điểm, sửa dáng, hiển thị) chỉ giao tiếp qua dữ liệu đơn giản tuân thủ đúng Hợp đồng JSON Schema ở Mục 14, để thay thế được từng khối độc lập.
- Chỉ sửa phần liên quan tới việc đang làm, không viết lại cả tệp.
- Trả lời ngắn gọn, chỉ nêu rõ những gì đã đổi và cách thử trên điện thoại thật.
- Nếu đặc tả có chỗ mơ hồ hoặc mâu thuẫn, hỏi lại người dùng thay vì tự đoán.

## Bắt đầu từ đâu (Lộ trình 10 bước hoàn thành Tầng 1)

Làm theo đúng thứ tự dưới đây. Mỗi việc hoàn thành và được người dùng thử trực tiếp trên điện thoại thật thì mới sang việc sau.

| Bước | Nội dung triển khai | Cách kiểm tra nhanh |
| --- | --- | --- |
| Việc 1 | Tạo dự án Vite với JavaScript thuần, không framework. | Chạy được trang trống trên laptop. |
| Việc 2 | Đưa lên Cloudflare Pages để có HTTPS. | Mở được đường dẫn trên Safari iPhone. |
| Việc 3 | Màn hình đầu có nút “Bắt đầu”. Bấm vào thì xin quyền camera và cảm biến. | Bấm nút trên iPhone, hiện hộp thoại cấp quyền hợp lệ. |
| Việc 4 | Hiện hình camera sau lên thẻ `video`, thêm `canvas` trong suốt phía trên. | Thử bằng webcam laptop trước, sau đó kiểm tra trên iPhone. |
| Việc 5 | Xin độ phân giải cao nhất máy hỗ trợ, hiện mức thực tế nhận được ở bảng gỡ lỗi. | Đối chiếu thông số độ phân giải thực tế hiển thị trên iPhone. |
| Việc 6 | Đọc cảm biến nghiêng (IMU), in số lên bảng gỡ lỗi, vẽ đường chân trời trên canvas, xanh khi thẳng. | Nghiêng máy trái/phải, đường chân trời bám mượt và đổi xanh khi thẳng. |
| Việc 7 | Vòng lặp khung hình: vẽ mỗi khung (60 FPS nếu có thể), phân tích nặng khoảng 5–10 lần/giây. | Kiểm tra FPS và độ trễ trên bảng gỡ lỗi; máy ổn định. |
| Việc 8 | Tệp cấu hình cho mọi ngưỡng, nút chuyển tỉ lệ khung, zoom số có dự phòng, và nút lật camera sau/trước (tự lật gương trên cam trước, tăng `cameraResetSeq` & xóa bộ đệm làm mượt khi đổi cam). | Đổi tỉ lệ, thử zoom và bấm lật cam sau ↔ trước mượt, không lỗi ngược hình. |
| Việc 9 | PWA: tệp khai báo (`manifest`), service worker lưu cache trang/thư viện/mô hình, dòng báo “có bản mới, bấm để tải”. | Cài lên màn hình chính iPhone, bật chế độ máy bay vẫn mở được. |
| Việc 10 | Nút chụp và lưu ảnh bằng bảng chia sẻ (iPhone) / ImageCapture (Android), bảo toàn độ phân giải gốc và không dính lớp vẽ canvas. | Kiểm tra ảnh trong thư viện đạt độ phân giải cao nhất và sạch hoàn toàn overlay. |

**Điểm chuyển tầng:** Sau Việc 10 là xong Tầng 1. Tiếp theo sang Tầng 2, bắt đầu bằng phần ánh sáng (Mục 3.1).

> **Câu lệnh mẫu để đưa cho Antigravity:**  
> “Đọc tài liệu đặc tả này, nhất là phần Luật làm việc và Hợp đồng dữ liệu ở Mục 14. Chỉ làm việc số 1 trong phần Bắt đầu từ đâu. Khi xong, dừng lại, nói rõ đã đổi gì và cách tôi thử, rồi chờ tôi báo kết quả trước khi làm việc tiếp theo.”

---

## 0. Nguyên tắc chung

- Web app dạng PWA, chạy trên Safari iPhone và Chrome Android, không cần Mac, không cần server.
- Chạy hoàn toàn trên máy (edge computing), dùng được offline sau khi cài lên màn hình chính.
- Host miễn phí trên Cloudflare Pages, có HTTPS bắt buộc cho WebRTC và cảm biến.
- JavaScript thuần cộng Vite, không dùng framework.
- Xây từ dưới lên: tầng dưới tuyệt đối không biết gì về tầng trên.
- Mỗi lần chỉ làm một việc, kiểm tra thực tế trên điện thoại xong mới sang việc sau.
- Mỗi khối chỉ giao tiếp với nhau bằng dữ liệu đơn giản tuân thủ Hợp đồng JSON Schema (Mục 14), để thay thế được từng khối. Đặc biệt khối camera phải thay được, phòng khi làm bản native hoặc gắn camera ngoài.
- Chỉ hiện một chỉ dẫn mỗi lần, ít và nhẹ; lớp sửa dáng 2D bỏ hoàn toàn văn bản trên màn hình ngắm.

## 1. Kiến trúc Sáu tầng

| Tầng | Tên tầng | Trách nhiệm cốt lõi |
| --- | --- | --- |
| Tầng 1 | Nền tảng | Camera (sau/trước + lật gương + reset seq), cảm biến IMU, vòng lặp khung hình, zoom, PWA offline, chụp & lưu ảnh gốc. |
| Tầng 2 | Nhận biết | Biến khung hình và tín hiệu cảm biến thành các con số đo và dữ kiện 2D thô (ánh sáng, hình học, điểm mốc cơ thể/mặt). Không đưa lời khuyên. |
| Tầng 3 | Thuật toán đánh giá | Chấm điểm từng yếu tố, chọn đúng 1 chỉ dẫn quan trọng nhất và quản lý pha bàn giao mềm khóa khung / nới dung sai (State Lock). |
| Tầng 4 | Chức năng theo thể loại | Các bộ luật cắm vào Tầng 3: Chung → Người (Bố cục cơ bản + Sửa dáng 2D đường bo cong cố định kiểu Huawei) → Phong cảnh → Đồ ăn. |
| Tầng 5 | Cách sử dụng (UI/Canvas) | Giao diện tối giản, vẽ mũi tên/đường chân trời và lớp SVG đường bo cong cố định không chữ (Double-Stroke), công tắc điều khiển. |
| Tầng 6 | Kiểm chứng và học | Thu thập cặp ảnh đối chứng, chấm mù (blind test), lưu log hiệu năng và fine-tune mô hình nhẹ đưa lên web bằng ONNX. |

## 2. Tầng 1: Nền tảng

### 2.1 Camera

- Mặc định xin camera sau, độ phân giải khoảng 720p cho luồng phân tích; tích hợp sẵn nút lật sang camera trước ngay trong khối camera để không phải sửa lại nền tảng khi làm nhánh Người.
- Khi chuyển sang camera trước: tự động lật ngang (mirror) hình xem trước và lớp vẽ canvas cho khớp phản xạ soi gương; xuất cờ trạng thái camera (`rear` / `front`) và cờ `isMirrored` trong `CameraFrameMeta`.
- Khi lật camera (sau ↔ trước): lập tức tăng bộ đếm `cameraResetSeq` lên 1, xóa sạch bộ đệm làm mượt và hủy trạng thái khóa khung cũ để các tầng trên đọc lại tỉ lệ/góc nhìn của luồng camera mới.
- Hình đưa vào thẻ `video`, phía trên đặt một `canvas` trong suốt. Mọi mũi tên, đường kẻ và đường viền dáng đều vẽ lên canvas này.
- Chạy thử trên laptop bằng webcam trước khi kiểm tra trên điện thoại.

### 2.2 Cảm biến nghiêng (IMU)

- Màn hình đầu có nút “Bắt đầu”. Bấm vào là xin đồng thời cả quyền camera và cảm biến, vì Safari iPhone bắt buộc phải có thao tác chạm của người dùng.
- Phải xác định hướng cầm máy (dọc hay ngang) trước khi tính góc lệch nghiêng (`roll`) và góc chúc/ngửa (`pitch`).

### 2.3 Vòng lặp khung hình

- Vẽ lại mỗi khung hình cho mượt (tối ưu bám nhịp hiển thị màn hình).
- Phần phân tích nặng chạy khoảng 5 đến 10 lần mỗi giây (throttle theo cấu hình).
- Kết quả đo được làm mượt qua vài lần đo gần nhất để không nhấp nháy.

### 2.4 Zoom

- Tách thành khối zoom riêng. Thử zoom thật (quang học/phần cứng) của máy trước, nếu trình duyệt không hỗ trợ thì lùi về zoom số.
- Chỉ dùng camera chính. Safari thường không cho web truy cập trực tiếp ống kính tele hay góc siêu rộng, cần kiểm chứng trên máy thật.
- Khi zoom, mọi bước phân tích và tọa độ chuẩn hóa `0.0 → 1.0` phải tính theo đúng vùng hình đã zoom.

### 2.5 Bổ sung

- Bảng gỡ lỗi ở góc màn hình: số khung hình mỗi giây (FPS), độ nghiêng, độ sáng, độ trễ (latency) và độ phân giải cao nhất thực tế đạt được.
- Một tệp cấu hình chính (`config.json`) chứa mọi ngưỡng; tách riêng tệp `poses.config.json` cho cấu hình dáng mẫu 2D khi triển khai nhánh Người.
- Giữ màn hình luôn sáng (Wake Lock) trong suốt quá trình sử dụng.
- Nút chụp và lưu ảnh làm đơn giản, đặt ở cuối Tầng 1.
- Không làm chỉnh phơi sáng thủ công hay đổi ống kính ở tầng này.

### 2.6 PWA

- Tệp khai báo (`manifest`) tên và biểu tượng ứng dụng, cộng service worker lưu cache trang, mô hình và thư viện cục bộ.
- Có dòng thông báo “có bản mới, bấm để tải”, để Safari iPhone không giữ kẹt phiên bản cũ.
- Triển khai mục này ở bước gần cuối của Tầng 1 (Việc 9).

### 2.7 Điều kiện xong Tầng 1

- Camera sau chạy toàn màn hình trên iPhone và nút lật sang camera trước hoạt động mượt, hiển thị đúng chiều gương.
- Đọc được độ nghiêng và in ra số ổn định trên màn hình.
- Vòng lặp ổn định, máy không nóng bất thường sau 5 phút sử dụng liên tục.
- Cài lên màn hình chính, bật chế độ máy bay vẫn mở và chạy được ứng dụng.

## 3. Tầng 2: Nhận biết

**Nguyên tắc:** Tầng này chỉ đo và xuất dữ liệu 2D theo JSON Schema (`PerceptionData`), tuyệt đối không đưa lời khuyên. Mọi kết luận kiểu “nên lùi lại” thuộc Tầng 3.

### 3.1 Ánh sáng (làm bằng code thuần, không cần train)

Thu nhỏ khung hình xuống khoảng 160 × 90 điểm ảnh, đổi sang độ sáng (luma) từ 0 đến 255. Tính các chỉ số sau theo hai vùng: cả khung và vùng chủ thể (khuôn mặt nếu có):

- Độ sáng trung bình (`mean luma`).
- Phần trăm điểm ảnh quá sáng (gần trắng) và quá tối (gần đen).
- So sánh độ sáng vùng giữa với vùng rìa để phát hiện ngược sáng.
- Độ tương phản trong vùng mặt để đánh giá khuôn mặt còn chi tiết hay không.

> **Quy tắc quan trọng về xử lý ánh sáng nghệ thuật:**  
> Ánh sáng nghịch, ánh sáng viền tóc hay nắng hắt vào mặt có thể rất đẹp, nên **KHÔNG** tự động coi là lỗi:
> - Chỉ báo lỗi cháy sáng khi vùng mặt thật sự cháy trắng hoặc mất chi tiết.
> - Báo cháy sáng toàn khung khi hơn khoảng 5% điểm ảnh gần trắng.
> - Ngược sáng chỉ là gợi ý nhẹ và có công tắc “chấp nhận ngược sáng” để tắt.
> - Đánh giá ánh sáng đẹp/xấu về mặt thẩm mỹ để dành cho mô hình học ở Tầng 6.

### 3.2 Hình học

- Độ nghiêng (`roll`) và góc chúc/ngửa (`pitch`) lấy từ cảm biến IMU, chạy liên tục, rất nhanh và chắc chắn; dùng `pitch` để phân nhóm góc máy (`cameraAngleGroup`: `eye` / `low` / `high`).
- Đường chân trời trong ảnh tìm bằng mô hình AI phân đoạn bầu trời và mặt đất (MediaPipe hoặc mô hình ONNX nhỏ), lấy ranh giới giữa hai vùng làm đường chân trời. Không dùng OpenCV, chạy thỉnh thoảng vài lần mỗi giây.
- **Quy tắc kết hợp:** nếu tìm được đường chân trời dài, kéo ngang gần hết khung thì ưu tiên dùng nó để chỉnh. Nếu không rõ thì lùi về cảm biến IMU.
- Cảnh nhiều đường thẳng nhân tạo như phố xá, nhà cửa dễ gây nhầm lẫn nên chỉ tin kết quả phân đoạn khi đường đủ dài và đủ độ tin cậy.
- **Độ rung (`shakeScore`):** đo từ cảm biến chuyển động (độ biến thiên gia tốc và tốc độ xoay trong khoảng 0,3 đến 0,5 giây gần nhất), xuất ra một con số rung duy nhất. Ngưỡng đặt trong tệp cấu hình và chỉnh theo thực tế.

### 3.3 Đối tượng (2D thuần túy)

- Dùng MediaPipe chạy bằng WebAssembly để lấy các điểm mốc 2D trên cơ thể và khuôn mặt kèm chỉ số độ tin cậy từng khớp (`visibility`).
- Báo ra dữ kiện thô (tọa độ chuẩn hóa `0.0 → 1.0`): số lượng người (`personCount`), vùng khung bao chủ thể, kích cỡ, điểm mốc nào bị cắt ra ngoài mép khung.
- Suy diễn ngữ cảnh 2D cục bộ ngay từ tọa độ sẵn có — tuyệt đối không ước lượng chiều sâu 3D, không chạy thêm mô hình nhận diện đồ vật (ghế, bàn, tường):
  - **Cỡ khung (`frameScale`):** tự suy ra toàn thân (`full_body`), bán thân (`half_body`) hoặc cận mặt (`close_up`) dựa trên kích cỡ vùng người và các điểm mốc bị cắt mép.
  - **Tư thế gốc (`postureBase`):** tự phân biệt đứng (`standing`) hay ngồi (`sitting`) dựa trên tương quan tọa độ 2D hông–gối–vai.
  - **Lỗi mặt khách quan** (làm ở phần sau cùng của Tầng 2): nhắm mắt, mặt quay quá nghiêng, mặt bị che khuất.
- Không chấm điểm biểu cảm cười thế nào cho đẹp — giữ quyền tự quyết cho người chụp.

### 3.4 Điều kiện xong Tầng 2

- Bảng gỡ lỗi hiển thị đủ các số đo ánh sáng, độ nghiêng, góc chúc/ngửa, đường chân trời, độ rung, vị trí người, cỡ khung và độ tin cậy điểm mốc.
- Các số đo ổn định, không nhảy loạn khi giữ yên điện thoại.

## 4. Tầng 3: Thuật toán đánh giá

Tầng này nhận gói `PerceptionData` từ Tầng 2, chấm điểm từng yếu tố, chọn đúng một chỉ dẫn quan trọng nhất và điều phối trạng thái khóa khung sang Tầng 4/5.

### 4.1 Chấm điểm

- Mỗi yếu tố (chân trời, ánh sáng, vị trí người, khoảng trống đầu, cắt khớp, lỗi mặt) có điểm từ 0 đến 1 trong code. Khi hiển thị ra màn hình (nếu có) thì nhân 10.
- Mỗi yếu tố có trọng số (độ quan trọng) riêng lưu trong tệp cấu hình. Ví dụ: cháy sáng vùng mặt nặng hơn chân trời lệch nhẹ.
- Hàm chấm điểm đóng gói trong một khối riêng biệt, chỉ nhận số vào và trả điểm ra để sau này thay thế bằng mô hình học máy (Tầng 6) mà không phải sửa các tầng khác.

### 4.2 Chọn chỉ dẫn & Cơ chế bàn giao mềm (State Lock)

- Lấy yếu tố có tích `(mức mất điểm × độ quan trọng)` lớn nhất và chỉ hiển thị đúng một chỉ dẫn đó.
- Giữ một chỉ dẫn hiển thị tối thiểu khoảng 0,5 giây trước khi đổi sang chỉ dẫn mới để tránh giật mắt.
- Khi mọi yếu tố đạt ngưỡng thì báo “sẵn sàng chụp”, đồng thời xuất cờ `frameReady = true` và vùng tọa độ neo 2D (`lockedAnchorNorm`).
- Mỗi chỉ dẫn (ở pha căn khung) kèm lý do ngắn gọn, ví dụ “mặt bị cháy sáng”.
- **Cảnh báo rung ưu tiên cao:** khi độ rung vượt ngưỡng thì chỉ dẫn lập tức là “giữ vững máy” vì ảnh mờ không cứu được. Trạng thái “sẵn sàng chụp” / `frameReady` chỉ bật khi máy đã yên liên tục khoảng 0,5 giây.

#### Cơ chế bàn giao mềm sang Sửa dáng 2D (khi bật công tắc sửa dáng ở thể loại Người)

- **Pha 1 — Khóa góc chụp trước (`ADJUST_FRAME`):** Bắt buộc đạt `frameReady` (góc chụp ngon, ánh sáng ổn, máy yên) rồi mới kích hoạt lớp sửa dáng. Không bao giờ sửa góc máy và sửa dáng người mẫu cùng lúc.
- **Pha 2 — Nới dung sai (`POSE_GUIDANCE` & State Lock):** Ngay khi bàn giao sang pha sửa dáng, hệ thống tự động nới rộng biên độ dung sai góc máy theo hệ số `toleranceMultiplier` trong tệp cấu hình (ví dụ `1.6x–2.0x`, không ép khớp cứng 100%). Nhờ đó tay người cầm máy hơi rung nhẹ lúc chờ mẫu chỉnh dáng sẽ không bị giật ngược về Pha 1 hay xóa đường viền. Hệ thống chỉ thu hồi quyền về `ADJUST_FRAME` khi góc máy dịch chuyển vượt ngưỡng nới lỏng hoặc người dùng tắt chế độ sửa dáng.
- **Pha 3 — Khoảng lặng chốt dáng (`POSE_LOCKED` & Hysteresis):** Khi mọi cụm khớp của dáng mẫu đã đạt ngưỡng dung sai, đóng băng trạng thái ổn định trong 2–3 giây (bỏ qua dao động nhỏ do hít thở, chớp mắt) để người dùng thoải mái bấm chụp.

### 4.3 Luật rút từ video

- Luật rút ra từ video dạy chụp ảnh được lưu trong tệp riêng, mỗi luật ghi rõ nguồn video và điều kiện đo được (ví dụ: chừa khoảng trống trên đầu khoảng 1/10 chiều cao khung).
- Quy trình: chép lời video bằng Whisper trên laptop → đưa văn bản cho Antigravity rút luật theo từng nhóm 5–10 video, bắt đầu từ nhóm chụp người. Luật mâu thuẫn được đánh dấu để người dùng quyết định.

### 4.4 Điều kiện xong Tầng 3

- Đưa vào bộ số giả định (unit test cục bộ), hàm trả về đúng chỉ dẫn mong đợi và chuyển đúng vòng đời trạng thái `ADJUST_FRAME → POSE_GUIDANCE → POSE_LOCKED`.

## 5. Tầng 4: Chức năng theo thể loại

Mỗi thể loại là một bộ luật độc lập cắm vào Tầng 3, xây dựng cuốn chiếu lần lượt. Xong thể loại nào sử dụng ngay thể loại đó, không chờ làm hết:

### 5.1 Thể loại 1 — Chung (làm đầu tiên)

Chân trời thẳng, lưới bố cục 1/3, cảnh báo cháy sáng mặt/toàn khung, thiếu sáng và độ rung.

### 5.2 Thể loại 2 — Người (gồm 2 bước nối tiếp: 2a → 2b)

#### Bước 2a: Bố cục người cơ bản

Vị trí đặt chủ thể theo bố cục, khoảng trống trên đầu (`headroom`), cảnh báo cắt khớp tay/chân, và các lỗi mặt khách quan (nhắm mắt, quay quá nghiêng, bị che).

#### Bước 2b: Vẽ viền bo cong cố định 2D (kiểu Huawei) & Sửa dáng trực tiếp không chữ

- **Nguồn dữ liệu đầu vào:** Chỉ đọc gói dữ liệu phẳng 2D từ Tầng 2 (`PerceptionData`) và trạng thái khóa khung từ Tầng 3 (`EvaluationState`). Toàn bộ danh mục dáng và ngưỡng khớp góc lưu trong `poses.config.json`.
- **Nét vẽ bo cong cố định (Static Segmented SVG):** Không dùng thuật toán nội suy hay bẻ cong đường viền động. Sử dụng bộ file SVG vẽ sẵn cố định theo phong cách nét cong bo mềm liền mạch kiểu Huawei, đã tách sẵn ID theo từng đoạn khớp (xem chi tiết quy chuẩn ở Mục 14.6).
- **Tập trung vào dáng tự thân:** Vì hệ thống không nhận diện đồ vật (ghế, bàn, tường), bộ SVG fix cứng thiết kế các dáng đẹp dựa trên hình thể đầu–vai–tay–chân tự nhiên, tránh các dáng lệ thuộc vị trí lưng ghế hay mép bàn để nét vẽ không bị lơ lửng lệch vật thể thật.
- **Ràng buộc theo khung đã khóa:** Chỉ lọc và đề xuất các mẫu dáng khớp đúng bộ 4 điều kiện (`cameraMode` + `frameScale` + `cameraAngleGroup` + `postureBase`) từ Tầng 2/3, tránh đề xuất dáng làm tay chân bung ra ngoài khung hình vừa chốt.
- **Co giãn đồng đều 1 trục & Giảm chấn:** Phóng to/thu nhỏ khung SVG đồng tỉ lệ theo duy nhất 1 trục chuẩn (độ rộng vai hoặc chiều cao chủ thể), không kéo méo theo khung chữ nhật; đặt tâm bám mềm theo `lockedAnchorNorm` có lọc làm mượt để tránh rung giật theo tay cầm máy.
- **Sửa dáng trực tiếp 1 lỗi ưu tiên/lần:** So khớp góc theo từng cụm khớp ưu tiên (thân/vai → tay → đầu/chân) và chỉ xuất đúng 1 `activeSegmentId` bị lệch nhiều nhất; bộ phận nào vào vùng dung sai thì đưa vào `lockedSegmentIds` trước khi chuyển sang đoạn kế tiếp.
- **Cơ chế rơi cấp an toàn (Graceful Fallback):** Khi độ tin cậy trung bình `avgVisibility` tụt dưới ngưỡng cấu hình (thiếu sáng, ngược sáng mạnh, mặc áo quá rộng, khớp bị che khuất) HOẶC phát hiện từ 2 người trở lên (`personCount >= 2`) → tự động đặt `fallbackStatic = true`, tắt vòng so khớp từng đoạn và hạ mượt về hiển thị khung viền bo cong tĩnh để người dùng tự căn bằng mắt.

| Tiêu chí | Camera trước (Tự đạo diễn) | Camera sau (Chụp cho người khác) |
| --- | --- | --- |
| **Chiều hiển thị SVG** | Tự động lật ngang (`mirrorX = true`) đồng bộ khung soi gương để người dùng chỉnh đúng phản xạ. | Giữ nguyên hệ tọa độ gốc (`mirrorX = false`). |
| **Phân nhóm bộ dáng** | Tách 2 nhóm: `front_handheld` (bỏ qua lệch vai tự nhiên của tay giơ máy) và `front_tripod` (sửa đủ hai vai/tay). | Đầy đủ nhóm dáng bán thân, toàn thân tự thân khớp cỡ khung Tầng 3 bàn giao. |
| **Thứ tự ưu tiên sửa** | 1. Vị trí đầu/mắt → 2. Độ nghiêng đầu & xoay vai → 3. Tay tự do (nếu đặt cố định). | 1. Khóa góc & rung máy trước → 2. Vị trí thân/xoay vai → 3. Tay/chân → 4. Độ nghiêng đầu. |
| **Xử lý khi lật camera** | Lập tức xóa bộ đệm làm mượt, hủy State Lock và trả về pha `ADJUST_FRAME`. | Tương tự — không tái sử dụng dữ liệu khóa khung của camera cũ. |

### 5.3 Thể loại 3 — Phong cảnh

Phân đoạn bầu trời, mặt đất, mặt nước; hướng dẫn vị trí đặt đường chân trời và tìm tiền cảnh.

### 5.4 Thể loại 4 — Đồ ăn

Nhận diện món ăn, gợi ý góc chụp phù hợp (như từ trên xuống) và cảnh báo bóng đổ lên món ăn.

## 6. Tầng 5: Cách sử dụng (Giao diện & Lớp vẽ Canvas)

- Chỉ hiển thị một chỉ dẫn mỗi lần; mũi tên, lưới và đường chân trời vẽ trực tiếp trên canvas trong suốt.
- Viền hoặc đường chân trời chuyển xanh khi đạt ngưỡng, báo “sẵn sàng chụp” bằng một dấu hiệu thị giác nhẹ nhàng.
- **Lớp vẽ viền sửa dáng 2D không chữ (khi bật ở thể loại Người):**
  - Loại bỏ 100% văn bản trên khung ngắm ở chế độ sửa dáng; giao tiếp thuần túy bằng đường bo cong mềm liền mạch kiểu Huawei bọc rộng hơn cơ thể thật 10–15% để tạo vùng dung sai tự nhiên.
  - **Kỹ thuật vẽ hai lớp nét (Double-Stroke):** Luôn vẽ một lớp viền bóng tối mờ siêu mảnh (`rgba(0,0,0,0.45)`) nằm dưới lớp nét trắng/xanh sáng để đường viền nổi rõ trên cả nền trời gắt hoặc quần áo trắng.
  - **Trạng thái màu sắc trực quan:** Tổng thể đường viền giữ nét trắng mảnh bán trong suốt; duy nhất đoạn cong khớp `activeSegmentId` phát nhịp sáng nhẹ hoặc luồng sáng chạy dọc nét; các đoạn trong `lockedSegmentIds` chuyển nét liền sáng dịu; khi `isPoseLocked = true` cả vòng kín lóe nhẹ 1 nhịp xác nhận rồi đứng yên 2–3 giây.
  - **Nút đổi nhanh mẫu dáng:** Cho phép chạm hoặc vuốt đổi qua lại 1–2 mẫu SVG khác trong cùng nhóm tương thích mà không làm mất trạng thái khóa góc của Tầng 3.
- **Hệ thống công tắc tối giản:** Công tắc tắt toàn bộ chỉ dẫn, công tắc “chấp nhận ngược sáng”, công tắc bật/tắt chế độ sửa dáng 2D, nút chọn tỉ lệ khung hình và nút lật camera sau/trước.
- **Nút chụp đơn giản:** Lưu ảnh gốc sạch hoàn toàn (tuyệt đối không ghi dính lớp canvas/viền dáng vào ảnh xuất ra), kèm lưu metadata/khung hình trước khi chụp phục vụ Tầng 6.
- Giữ màn hình ngắm thông thoáng, không chữ dài.

## 7. Tầng 6: Kiểm chứng và học

### 7.1 Kiểm chứng thực tế (Blind Test)

- Chụp cùng một bối cảnh hai lần (có và không có hướng dẫn của app), thu thập khoảng 200 cặp ảnh đối chứng.
- Nhờ nhiều người chấm mù (blind test). Nếu ảnh có hướng dẫn không thắng rõ rệt thì tập trung sửa bộ luật, không thêm tính năng mới.
- Lưu trữ trọn bộ kết quả chấm mù (ảnh, bộ chỉ dẫn đã dùng, điểm người chấm) đi kèm log hiệu năng (latency, FPS, nhiệt độ thiết bị). Đây đồng thời là tập dữ liệu có nhãn để fine-tune ở bước sau (tách biệt hoàn toàn tập train/test) và đạt chuẩn phục vụ báo cáo khoa học/kỹ thuật.
- **Thứ tự bắt buộc:** Luật + mô hình sẵn có trước → kiểm chứng bằng chấm mù → rồi mới fine-tune mô hình nhỏ từ dữ liệu đã chấm. Không train trước khi có thước đo đáng tin cậy.

### 7.2 Gom nhóm ánh sáng và học máy

- Dùng mô hình như CLIP để tự động gom ảnh thành các nhóm kiểu ánh sáng (ánh sáng viền, ngược sáng, ánh sáng mềm, v.v.).
- Người dùng đặt tên từng nhóm và tách các nhóm bị lẫn nhiều kiểu. Chỉ cần đặt tên vài chục nhóm, không phải chấm thủ công từng ảnh.
- Ảnh nền lấy từ bộ công khai như AVA cộng thêm vài trăm ảnh tự gắn nhãn. Fine-tune trên Google Colab miễn phí, chuyển sang định dạng ONNX để chạy trực tiếp trên web.
- Chỉ triển khai Tầng 6 sau khi các luật ở Tầng 3 đến Tầng 5 chạy ổn định. Nếu phát hành công khai cho người dùng ngoài thì phải huấn luyện lại bằng bộ dữ liệu có giấy phép thương mại rõ ràng.

## 8. Thứ tự triển khai tổng thể

Tuân thủ chặt chẽ lộ trình cuốn chiếu để sớm có bản dùng thực tế trên iPhone mà không phải sửa lại kiến trúc nền:

1. **Giai đoạn 1 (Bản dùng hằng ngày — Daily MVP):** Tầng 1 (đã có sẵn nút lật cam sau/trước & `cameraResetSeq`) → Tầng 2 phần ánh sáng và hình học → Tầng 3 với bộ luật Chung → Tầng 5 giao diện cơ bản.
2. **Giai đoạn 2 (Nhánh Người hoàn chỉnh):** Tầng 2 phần Đối tượng 2D (MediaPipe) → Tầng 4 nhánh Người bước 2a (Bố cục cơ bản) → nối thẳng bước 2b (Sửa dáng 2D đường bo cong cố định SVG không chữ + State Lock Tầng 3 + lớp vẽ Double-Stroke Tầng 5).
3. **Giai đoạn 3 (Mở rộng thể loại):** Tầng 4 nhánh Phong cảnh → nhánh Đồ ăn.
4. **Giai đoạn 4 (Kiểm chứng & Học):** Tầng 6 (Blind test 200 cặp, phân tích log và fine-tune ONNX).

## 9. Tỉ lệ khung hình

- Có nút chuyển nhanh tỉ lệ ảnh đầu ra, ví dụ `4:3`, `16:9` (1920 × 1080) và `1:1`.
- Khung xem trước cắt đúng theo tỉ lệ đã chọn để khung ngắm khớp tuyệt đối với ảnh chụp cuối cùng.
- Danh sách tỉ lệ lưu trong tệp cấu hình. Mọi thuật toán phân tích, tọa độ chuẩn hóa (`0.0 → 1.0`) và vị trí đặt SVG đều đọc từ khung đã cắt, không viết cứng.
- iPhone mặc định xuất cảm biến tỉ lệ 4:3, nên với camera điện thoại bắt buộc cắt khung xem trước đúng tỉ lệ người dùng chọn.

## 10. Camera ngoài làm nguồn hình (mở rộng sau, không bắt buộc)

- **Ý tưởng cốt lõi:** Gắn camera ngoài không giới hạn hãng (như DJI Osmo, hoặc máy ảnh Canon, Nikon, Sony, Hasselblad) vào điện thoại qua cổng USB-C. Ứng dụng web đóng vai trò màn hình hiển thị và vẽ lớp chỉ dẫn bố cục/dáng, còn người dùng bấm nút chụp trực tiếp trên máy ngoài để lưu ảnh chất lượng cao nhất vào thẻ nhớ.
- Khối camera (Tầng 1) thiết kế theo kiến trúc cắm rút được (pluggable) để đổi mượt nguồn vào giữa camera điện thoại và camera ngoài.
- **Với máy DJI:** sử dụng chế độ webcam qua USB-C. Khả năng iPhone 16e (USB-C) và Safari nhận camera ngoài cùng độ trễ hiển thị cần được kiểm chứng trên thiết bị thật. Web không ra lệnh chụp cho máy DJI (theo hiểu biết hiện tại DJI không mở điều khiển ngoài, cần kiểm chứng); cần chỉnh tỉ lệ trên DJI khớp tỉ lệ khung ngắm (ví dụ `16:9`).
- **Với máy ảnh Canon, Nikon, Sony, Hasselblad:** kết nối qua chế độ USB Webcam của hãng hoặc thiết bị thu HDMI sang USB để hiện như webcam chuẩn; người dùng bấm chụp trên thân máy để lưu thẳng vào thẻ nhớ.
- Đây là tính năng phụ, chỉ làm sau khi bản dùng camera điện thoại chạy mượt, hoàn toàn không ảnh hưởng thiết kế lõi.

## 11. Lưu ảnh và bảo toàn chất lượng

- **Nguyên tắc bảo toàn độ phân giải gốc:** Tách biệt hoàn toàn luồng phân tích (chạy trên bản thu nhỏ ~720p cho nhẹ và mát máy) với luồng chụp ảnh. Khi xin camera, đặt mức độ phân giải mong muốn rất cao để trình duyệt tự cấp mức tối đa cảm biến hỗ trợ (thường tới 4K), sau đó đọc lại và hiển thị mức thực tế đạt được trên bảng gỡ lỗi. Bước xuất file không nén sai chuẩn và tuyệt đối không vẽ dính lớp canvas chỉ dẫn hay đường viền dáng lên ảnh lưu.
- **Trên Android (Chrome):** ưu tiên dùng `ImageCapture` API của trình duyệt để chụp ảnh tĩnh ở độ phân giải đầy đủ từ cảm biến.
- **Trên iPhone (Safari):** do Safari chưa hỗ trợ đầy đủ `ImageCapture` API, thực hiện trích xuất khung hình trực tiếp từ luồng 4K. Lưu ý giới hạn nền tảng là khung hình từ luồng video trên web sẽ không có các lớp xử lý hậu kỳ gốc của iOS (như Smart HDR, Night Mode, ghép nhiều khung).
- **Lưu ảnh trên iPhone** thông qua bảng chia sẻ gốc của iOS (Web Share API — thêm 1 chạm “Lưu hình ảnh”) do web không được phép ghi thẳng vào thư viện ảnh.
- Lưu thẳng 1 chạm không qua bảng chia sẻ cần bản native: Android đóng gói APK trên Windows bằng Capacitor; iPhone cần máy Mac và Xcode.
- Tự động tải ảnh lên Google Drive là khả thi (đăng nhập 1 lần, tải vào thư mục chọn sẵn, xếp hàng khi offline) nhưng tạm chưa triển khai ở giai đoạn web MVP.
- Bản web là bước kiểm chứng hiệu quả thuật toán chỉ dẫn; chất lượng ảnh thương mại tối đa nằm ở hướng camera ngoài (DJI/máy ảnh) hoặc bản native sau này.

## 12. Tính năng bổ sung sau

- Tự động chỉnh ảnh kiểu Lightroom (bộ luật chỉnh sáng, vùng sáng/tối, cân bằng trắng, xoay thẳng đường chân trời, cắt khung), làm sau khi hoàn thiện phần chụp.
- Gom nhóm ánh sáng bằng AI rồi đặt tên để huấn luyện mô hình thẩm mỹ (Tầng 6).
- Tự động tải ảnh lên Google Drive.
- Đóng gói bản native cho Android (Capacitor) và iPhone (khi có máy Mac).

## 13. Quy trình phối hợp 2 người (Git-native) & Tối ưu Token

### 13.1 Chiến lược nhánh, Pull Request & Nguồn chuẩn duy nhất (SSOT)

- **Nhánh chính (`main`):** Luôn ở trạng thái ổn định, có thể triển khai bất kỳ lúc nào. Cấm tuyệt đối hành vi push trực tiếp vào `main`.
- **Nhánh tính năng / sửa lỗi:** Đặt tên theo chuẩn `feat/<ten-ngan>`, `fix/<ten-ngan>`, `docs/<ten-ngan>`.
- **Đồng bộ tuyến tính:** Luôn chạy `git fetch origin && git rebase origin/main` trước khi mở Pull Request (PR) và trước khi merge để giữ lịch sử gọn sạch, hạn chế xung đột.
- **Chốt chặn con người (Human-in-the-loop):** Mỗi PR chỉ giải quyết một mục tiêu nhỏ, ghi rõ 3 mục: *Thay đổi gì*, *Cách kiểm chứng*, *Rủi ro/ảnh hưởng*. Người còn lại bắt buộc review chéo và test trực tiếp trên điện thoại thật trước khi merge. Cấm tự động merge chỉ dựa trên AI hay CI.
- **Quy ước Commit & SSOT:** Dùng Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`). Phân định rạch ròi phạm vi module đang sửa để 2 máy không đụng chung một file lõi. Mọi thay đổi đặc tả cần đồng bộ vào bản `.md` trong repo Git làm nguồn đọc duy nhất cho cả hai máy Antigravity; lưu trạng thái bàn giao cuối phiên vào `SESSION_HANDOVER.md`.

### 13.2 Chính sách tối ưu Token khi dùng Antigravity

- **Ngữ cảnh gọn nhẹ:** Chỉ nạp đúng tệp, đoạn code, diff hoặc đúng phần Schema JSON liên quan trực tiếp đến tác vụ hiện tại; không dán toàn bộ repo vào khung chat.
- **Bàn giao qua tệp:** Cập nhật ngắn gọn trạng thái công việc vào `SESSION_HANDOVER.md` thay vì lặp lại lịch sử hội thoại dài.
- **Chia nhỏ tác vụ & Phân tầng mô hình:** Tách độc lập các bước kiểm tra → viết code → kiểm thử. Dùng mô hình nhẹ cho việc đơn giản, chỉ dùng mô hình mạnh cho quyết định kiến trúc và gỡ lỗi phức tạp.
- **Tận dụng kiểm thử cục bộ:** Chạy toàn bộ unit test cục bộ (0 token) để kiểm tra hợp đồng JSON và hàm chấm điểm trước khi nhờ AI review.

### 13.3 Quality Gate (Tiêu chuẩn kiểm duyệt bắt buộc trước khi merge)

| Cổng kiểm duyệt | Tiêu chuẩn bắt buộc đạt |
| --- | --- |
| **1. Hiệu năng & Kỹ thuật** | Pass 100% test cục bộ (bao gồm kiểm tra JSON Schema), không xung đột Git, độ trễ (latency), FPS và nhiệt độ nằm trong ngưỡng an toàn khi chạy trên iPhone thật ở cả camera sau và camera trước. |
| **2. Nghiệm thu con người** | Có xác nhận trực tiếp từ reviewer sau khi tự tay cầm điện thoại chạy thử bản deploy preview. |
| **3. Logic chỉ dẫn & Sửa dáng** | Chỉ dẫn nhất quán, không giật loạn, không gây nhiễu; đường viền bo cong không chữ nhìn rõ trên nền sáng/ngược nắng; tắt công tắc sửa dáng không làm hồi quy bất kỳ tính năng lõi nào. |
| **4. Chất lượng ảnh thực tế** | Kiểm tra ảnh lưu ra trên thiết bị thật: giữ đúng độ phân giải cao nhất từ cảm biến, không vỡ nét, không nén sai chuẩn và sạch hoàn toàn lớp vẽ canvas/viền dáng. |

## 14. Hợp đồng dữ liệu chuẩn hóa (JSON Schema) & Quy chuẩn SVG cố định

Mục này khóa chặt tên trường và kiểu dữ liệu giữa các khối để hai máy Antigravity có thể phát triển song song các tầng khác nhau mà không lệch khớp khi ghép nhánh.

### 14.1 Quy ước tọa độ 2D chung

- Toàn bộ tọa độ vị trí và kích thước (`x`, `y`, `w`, `h`, `cx`, `cy`) đều chuẩn hóa về thang số thực `0.0 → 1.0` tính trên khung hình đã cắt theo tỉ lệ người dùng chọn (`4:3`, `16:9`, `1:1`) và đã áp dụng zoom.
- Gốc tọa độ `(0.0, 0.0)` nằm ở góc trên bên trái khung ngắm; `(1.0, 1.0)` nằm ở góc dưới bên phải.
- Mọi góc đo dùng đơn vị độ (`deg`); mọi nhãn thời gian dùng `timestampMs` (epoch milliseconds).

### 14.2 Đầu ra Tầng 1 — Nền tảng (`CameraFrameMeta`)

Xuất từ khối Camera & Cảm biến xuống Tầng 2, Tầng 3 và Tầng 5. Trường `cameraResetSeq` tăng `+1` mỗi khi đổi camera sau ↔ trước (hoặc đổi nguồn camera ngoài) để các tầng trên tự xóa sạch bộ đệm cũ.

```json
{
  "timestampMs": 1735000000000,
  "cameraFacing": "rear",
  "isMirrored": false,
  "cameraResetSeq": 1,
  "aspectRatio": "4:3",
  "zoomFactor": 1.0,
  "analysisSize": { "width": 720, "height": 960 },
  "captureMaxSize": { "width": 3024, "height": 4032 },
  "imu": {
    "orientation": "portrait",
    "rollDeg": -1.2,
    "pitchDeg": 4.5,
    "cameraAngleGroup": "eye",
    "shakeScore": 0.08
  }
}
```

*(Enum: `cameraFacing`: `'rear' | 'front'`; `orientation`: `'portrait' | 'landscape'`; `cameraAngleGroup`: `'eye' | 'low' | 'high'`; trường tùy chọn mở rộng Mục 10: `deviceId?: string | null`, `deviceLabel?: string | null`.)*

### 14.3 Đầu ra Tầng 2 — Nhận biết 2D (`PerceptionData`)

Tầng 2 chỉ trả về số đo thô và suy diễn 2D cục bộ (cỡ khung, đứng/ngồi), tuyệt đối không chứa câu hướng dẫn hay quyết định chấm điểm.

```json
{
  "timestampMs": 1735000000000,
  "lighting": {
    "frameMeanLuma": 132,
    "overexposedPct": 1.8,
    "underexposedPct": 2.4,
    "backlitDiff": 18,
    "faceMeanLuma": 145,
    "faceContrast": 42,
    "isFaceBlownOut": false
  },
  "geometry": {
    "horizonDeg": -0.9,
    "horizonSource": "ai_segmentation",
    "horizonConfidence": 0.88,
    "isSteady": true
  },
  "subjects": {
    "personCount": 1,
    "primaryBoxNorm": { "x": 0.25, "y": 0.14, "w": 0.50, "h": 0.78 },
    "frameScale": "half_body",
    "postureBase": "standing",
    "clippedJoints": ["left_knee", "right_knee"],
    "faceIssues": [],
    "avgVisibility": 0.91,
    "landmarks2D": {
      "nose": { "x": 0.50, "y": 0.24, "v": 0.96 },
      "left_shoulder": { "x": 0.61, "y": 0.39, "v": 0.94 },
      "right_shoulder": { "x": 0.39, "y": 0.40, "v": 0.93 }
    }
  }
}
```

*(Enum: `horizonSource`: `'ai_segmentation' | 'imu'`; `frameScale`: `null | 'full_body' | 'half_body' | 'close_up'`; `postureBase`: `null | 'standing' | 'sitting'`. Khi `personCount === 0`, cho phép `null` cho `faceMeanLuma`, `faceContrast`, `primaryBoxNorm`, `frameScale`, `postureBase`. Trường tùy chọn mở rộng: `lighting.bands`, `geometry.horizonYNorm`, `geometry.steadyDurationMs`.)*

### 14.4 Đầu ra Tầng 3 — Chấm điểm & Khóa khung (`EvaluationState`)

Quản lý điểm từng yếu tố (`0.0 → 1.0`), 1 chỉ dẫn duy nhất khi đang căn khung và trạng thái bàn giao mềm sang Tầng 4b/Tầng 5.

```json
{
  "timestampMs": 1735000000000,
  "mode": "portrait",
  "scores": {
    "horizon": 0.95,
    "lighting": 0.90,
    "framing": 0.88,
    "headroom": 0.92,
    "jointCut": 1.0,
    "face": 1.0,
    "total": 0.93
  },
  "phase": "POSE_GUIDANCE",
  "frameReady": true,
  "activeGuidance": null,
  "stateLock": {
    "isLocked": true,
    "toleranceMultiplier": 1.8,
    "lockedAnchorNorm": { "cx": 0.50, "cy": 0.52, "scaleRef": 0.22 }
  }
}
```

*(Enum: `mode`: `'general' | 'portrait' | 'landscape' | 'food'`; `phase`: `'ADJUST_FRAME' | 'POSE_GUIDANCE' | 'POSE_LOCKED' | 'READY_TO_SHOOT'`.)*

### 14.5 Cấu hình dáng cố định (`poses.config.json`) & Đầu ra Tầng 4b (`PoseFeedbackState`)

#### Schema 14.5a — Cấu trúc một mục dáng trong `poses.config.json`

```json
{
  "id": "portrait_half_stand_45",
  "svgFile": "/assets/poses/portrait_half_stand_45.svg",
  "viewBox": "0 0 1000 1000",
  "compatible": {
    "cameraMode": ["rear", "front_tripod"],
    "frameScale": ["half_body"],
    "cameraAngleGroup": ["eye"],
    "postureBase": ["standing"]
  },
  "scaleAxis": "shoulder_width",
  "anchorNorm": { "x": 0.50, "y": 0.38 },
  "segments": [
    { "id": "seg-torso", "priority": 1, "rule": "shoulder_yaw_deg", "range": [15, 35] },
    { "id": "seg-left-arm", "priority": 2, "rule": "left_elbow_angle", "range": [110, 155] },
    { "id": "seg-head", "priority": 3, "rule": "head_tilt_deg", "range": [-12, 12] }
  ]
}
```

#### Schema 14.5b — `PoseFeedbackState` (Tầng 4b xuất thẳng cho Tầng 5 vẽ lên Canvas)

```json
{
  "enabled": true,
  "fallbackStatic": false,
  "selectedPoseId": "portrait_half_stand_45",
  "renderTransform": {
    "xNorm": 0.50,
    "yNorm": 0.40,
    "scale": 0.85,
    "mirrorX": false
  },
  "activeSegmentId": "seg-left-arm",
  "lockedSegmentIds": ["seg-torso"],
  "isPoseLocked": false
}
```

### 14.6 Quy chuẩn thiết kế tệp SVG đường bo cong cố định kiểu Huawei

Để giữ trải nghiệm nhẹ tuyệt đối trên Safari iPhone và nét vẽ mượt thẩm mỹ ngay từ đầu, toàn bộ dáng mẫu dùng tệp SVG tĩnh cố định (Static Segmented SVG) tuân thủ bảng quy chuẩn sau:

| Hạng mục quy chuẩn | Yêu cầu kỹ thuật bắt buộc |
| --- | --- |
| **Khung tọa độ chuẩn** | Tất cả file SVG dùng chung `viewBox="0 0 1000 1000"`, không nhúng ảnh bitmap, dung lượng mục tiêu dưới `10 KB/file`. |
| **Cấm văn bản nội bộ** | Tuyệt đối không chứa thẻ `<text>` hoặc nhãn chữ bên trong SVG để tránh nhiễu và tránh lỗi ngược chữ khi lật camera trước. |
| **Hình dáng bo cong & dung sai** | Sử dụng đường cong Bezier bo mềm liền mạch bao rộng bên ngoài hình thể thật khoảng `10–15%` nhằm tạo vùng dung sai tự nhiên cho nhiều dáng người khác nhau. |
| **Phân đoạn ID cố định** | Dù nhìn bên ngoài là một nét liền mạch kiểu Huawei, file SVG phải cắt khít điểm đầu–cuối thành các thẻ `<path>` có ID chuẩn: `#seg-torso`, `#seg-left-arm`, `#seg-right-arm`, `#seg-head`, `#seg-legs` để Tầng 5 tô sáng đúng 1 đoạn (`activeSegmentId`) và khóa các đoạn đã đạt (`lockedSegmentIds`). |
| **Vẽ 2 lớp nét (Double-Stroke)** | Tầng 5 vẽ 2 lượt trên cùng đường dẫn: lượt dưới viền bóng tối mờ `rgba(0,0,0,0.45)` dày hơn nét chính `2–3 px`; lượt trên nét trắng bán trong suốt (chờ), trắng/xanh phát nhịp sáng (đang sửa), hoặc nét liền sáng dịu (đã khóa). |
| **Phạm vi bộ mẫu ban đầu** | Ưu tiên chuẩn hóa trước 5–8 dáng tự thân thông dụng nhất (đứng bán thân nghiêng 45°, đứng toàn thân tự nhiên, ngồi tự nhiên, cam trước cầm tay, cam trước đặt cố định) — không thiết kế dáng bám cứng vào vị trí đồ vật ngoài. |
