# 13. THIẾT KẾ NGHIỆP VỤ & KIẾN TRÚC TÍCH HỢP ZALOPAY QR CODE (SANDBOX)

**Hệ thống:** Pet Spa AI — Nền tảng Quản lý Spa Thú Y có AI Hỗ trợ  
**Phạm vi tài liệu:** Thiết kế chi tiết tích hợp cổng thanh toán **ZaloPay Sandbox (API v2)** bằng **QR Code / Gateway Link** cho **cả hai điểm nghiệp vụ**:
1. **Tại bước đặt lịch (`Booking`)**: Khách hàng hoặc Lễ tân đặt hộ có thể thanh toán online ngay bằng QR Code ZaloPay.
2. **Tại quầy / Sau dịch vụ (`Invoice`)**: Lễ tân thu ngân tại quầy bằng QR Code ZaloPay (hoặc khách tự thanh toán hóa đơn chưa thu).

---

## 1. XÁC ĐỊNH KHÚC NGHIỆP VỤ TÍCH HỢP

### 1.1 Hai điểm tích hợp trong vòng đời dịch vụ

```text
[Điểm 1: Đặt lịch]                                          [Điểm 2: Tại quầy / Sau dịch vụ]
Khách / Lễ tân đặt lịch ──► Booking (pending/confirmed)     Lịch completed / Walk-in ──► Invoice (unpaid)
        │                                                               │
        ├── Chọn "Thanh toán sau tại quầy"                              └── Chọn hình thức "QR ZaloPay"
        │                                                                       │
        └── Chọn "Thanh toán online QR ZaloPay" ────────────────────────► Tạo đơn ZaloPay (/v2/create)
                                                                                │
                                                                                ▼
                                                                   Hiển thị QR Code + mở order_url
                                                                                │
                                                                    (Callback hoặc Query = 1)
                                                                                │
                                                                                ▼
                                                          Invoice (status='paid', method='zalopay')
                                                          + PaymentTransaction (paid) + Notification
```

### 1.2 Quy tắc liên kết `Booking` ⟷ `Invoice` khi thanh toán ở bước đặt lịch

Để **không phá vỡ** máy trạng thái `Booking` (`pending → confirmed → checked_in → in_progress → completed`) và **không phải viết logic tính doanh thu ở hai nơi**, thiết kế sử dụng mô hình **Prepaid Invoice**:

1. **Khi khách/lễ tân chọn thanh toán ZaloPay ở bước đặt lịch:**
   - Hệ thống vẫn tạo `Booking` theo đúng quy tắc chặn trùng và máy trạng thái (`pending` nếu khách đặt, `confirmed` nếu lễ tân đặt hộ).
   - Tạo `PaymentTransaction(booking=booking, invoice=None, status='pending')` và gọi ZaloPay `/v2/create` để lấy `qr_code` và `order_url`.
   - **Nếu khách quét QR / thanh toán thành công (`return_code == 1`):**
     - `PaymentTransaction` chuyển `paid` (`zp_trans_id`, `paid_at`).
     - Hệ thống tự động sinh luôn `Invoice` gắn `1-1` với `booking` ở trạng thái **`paid`**, `payment_method='zalopay'`, **NHƯNG giữ nguyên `booking.status`** (không ép nhảy sang `completed`).
     - *(Lưu ý kỹ thuật)*: Hiện hàm `create_invoice(booking)` trong `backend/billing/services.py` đang tự ép `booking.status = 'completed'`. Khi triển khai sẽ tách rõ tham số/hàm cho trường hợp **hóa đơn trả trước (`prepaid`)** để giữ nguyên `booking.status`.
   - **Khi KTV hoàn tất chăm sóc (`Booking → completed`) sau này:**
     - `complete()` gọi `create_invoice(booking)`: vì `booking` đã có `invoice` ở trạng thái `paid`, hàm trả về ngay `invoice` đó — **không tạo trùng hóa đơn, không thu tiền lại**.
   - **Nếu khách chọn ZaloPay lúc đặt lịch nhưng tắt modal / chưa quét QR:**
     - `Booking` vẫn tồn tại bình thường (`pending`/`confirmed`), chưa có `Invoice` `paid`.
     - Trong **Chi tiết lịch hẹn (`Bookings.jsx`)**, khách hoặc lễ tân có thể bấm **"Thanh toán QR ZaloPay"** để tiếp tục quét trả sau đó, hoặc để đến quầy làm xong rồi thu.

2. **Xử lý ngoại lệ khi `Booking` đã thanh toán trước (`invoice.status == 'paid'`):**
   - **Chỉnh sửa lịch (`update_booking`):** Nếu `booking` đã có `invoice` ở trạng thái `paid`, cho phép dời giờ/đổi KTV, **chặn đổi dịch vụ/gói làm thay đổi tổng tiền** (tránh lệch tiền đã thu).
   - **Hủy lịch (`cancel` / `reject`):** Nếu `booking` bị hủy sau khi đã thanh toán ZaloPay, giữ nguyên `Invoice` và ghi nhận đánh dấu cần đối soát hoàn tiền (`refund_required` / ghi chú hủy có hoàn tiền) để quản lý xử lý đối soát thủ công trên ZaloPay Merchant Portal (do phạm vi Sandbox không làm API Refund tự động).

---

## 2. XÁC ĐỊNH CÁC MÀN HÌNH TÁC ĐỘNG

### 2.1 Bảng tổng hợp màn hình

| Mã | Màn hình / Route | File Frontend | Vai trò | Thay đổi cụ thể |
|---|---|---|---|---|
| **M07** | **Modal Đặt lịch hẹn** (`/app/lich-hen`) | `frontend/src/pages/Bookings.jsx` | `customer`, `receptionist`, `manager` | Sau khi có báo giá hợp lệ (`quoteData.feasible`), thêm nhóm Radio **Hình thức thanh toán**: `Thanh toán sau tại quầy` / `Thanh toán ngay bằng QR ZaloPay`. Nếu chọn ZaloPay, sau khi tạo booking sẽ chuyển ngay modal sang bước hiển thị **QR Code ZaloPay** + nút mở cổng web + polling tự xác nhận. |
| **M06** | **Chi tiết lịch hẹn** (`/app/lich-hen`) | `frontend/src/pages/Bookings.jsx` | `customer`, `receptionist`, `manager` | Với lịch chưa hủy và chưa `paid`: hiện nút **"Thanh toán QR ZaloPay"** ngay trên thẻ thanh toán. Với lịch đã trả trước: hiện badge **"Đã thanh toán trước (ZaloPay)"** + nút xem/in hóa đơn. |
| **M12** | **Hóa đơn & Thu ngân** (`/app/hoa-don`) | `frontend/src/pages/Invoices.jsx` | `receptionist`, `manager`, `customer` | **Tại quầy:** Thêm lựa chọn `zalopay` (*"Quét QR Code ZaloPay"*) trong Modal Thu tiền & Modal Lập hóa đơn mới; hiển thị **QR Code ZaloPay** ngay trên Modal để khách quét tại quầy + polling tự động chốt `paid`.<br>**Khách hàng:** Thêm nút **"Thanh toán QR ZaloPay"** cho hóa đơn `unpaid`.<br>Đồng bộ cột/bộ lọc/nhãn in HTML & PDF cho phương thức `zalopay`, xử lý Return URL (`?zp_return=1`). |
| **M09** | **Bảng lễ tân** (`/app/bang-le-tan`) | `frontend/src/pages/ReceptionDesk.jsx` | `receptionist`, `manager` | Cột *Chờ trả* tự động hiện `Đã thanh toán` nếu khách đã trả trước lúc đặt lịch; bổ sung badge nhỏ `Đã trả trước` ở cột *Sắp đến* để lễ tân nhận biết lúc check-in; nếu chưa thu có thể bấm chuyển qua thu QR tại quầy. |
| **M03** | **Thống kê hoạt động** (`/app/thong-ke`) & Dashboard (`M02`) | `frontend/src/pages/Analytics.jsx` | `receptionist`, `manager` | Mở rộng biểu đồ tỷ lệ phương thức thanh toán từ 2 nhánh (`cash`, `transfer`) thành 3 nhánh (`cash`, `transfer`, `zalopay`). |
| **M02** | **Trang chủ khách hàng** (`/app/tong-quan`) | `frontend/src/pages/Home.jsx` | `customer` | Thẻ KPI *"Chi tiêu tích lũy — Có X hóa đơn chưa thu"* trỏ sang `/app/hoa-don?status=unpaid`; trạng thái thanh toán của lịch sắp tới tự đồng bộ. |
| **M20** | **Thông báo** (`/app/thong-bao`) | `frontend/src/pages/Notifications.jsx` | Mọi vai trò | Tự nhận thông báo `invoice_paid` khi QR ZaloPay thanh toán thành công (từ bất kỳ màn nào). |

### 2.2 Luồng UI chi tiết tại Modal QR Code ZaloPay (Dùng chung component `ZaloPayQrModal`)

Để tránh trùng lặp code giữa `Bookings.jsx` (M06/M07) và `Invoices.jsx` (M12), tạo 1 component dùng chung `frontend/src/components/ZaloPayQrModal.jsx`:

- **Đầu vào:** `open`, `targetType` (`'booking'` | `'invoice'`), `targetId`, `title`, `amount`, `onPaid(result)`, `onClose()`.
- **Nội dung hiển thị (dùng `antd` `QRCode` có sẵn trong `antd` v6.6.5):**
  1. Thông tin đơn (`Mã lịch / Số HĐ`, `Số tiền VND`, `Mã giao dịch app_trans_id`).
  2. `<QRCode value={tx.qr_code || tx.order_url} size={210} />` căn giữa để quét bằng app **ZaloPay Sandbox**.
  3. Nút **"Mở trang thanh toán ZaloPay (Web/Thẻ test)"** mở `tx.order_url` ở tab mới (dùng test thẻ `4111111111111111` trên máy tính nếu không dùng điện thoại).
  4. Thanh trạng thái `Spin` *"Đang chờ xác nhận thanh toán..."* — tự động gọi API `query` mỗi **3 giây**, kèm nút **"Kiểm tra ngay"** và **"Để sau / Đóng"**.
  5. Khi backend trả `paid` → hiện `Result` / `message.success` → gọi `onPaid()` để refresh danh sách Lịch hẹn / Hóa đơn ngay lập tức.

---

## 3. THIẾT KẾ DỮ LIỆU (BACKEND MODELS)

### 3.1 Cập nhật `Invoice` (`backend/billing/models.py`)

1. Mở rộng `Invoice.Method`:
   - `CASH = 'cash', 'Tiền mặt'`
   - `TRANSFER = 'transfer', 'Chuyển khoản'`
   - `ZALOPAY = 'zalopay', 'ZaloPay'`
2. **Xử lý `CheckConstraint` (`invoice_paid_needs_payment_info`):**
   - Hiện tại constraint bắt buộc `received_by IS NOT NULL` khi `status = 'paid'`.
   - Với thanh toán online/callback (`AllowAny`), cập nhật migration nới lỏng constraint để `received_by` bắt buộc khi thanh toán tay (`cash`/`transfer`), còn với `zalopay` vẫn cố gắng gán `tx.created_by` (hoặc `booking.client.user`) và không bị lỗi DB nếu `received_by` null.

### 3.2 Thêm model `PaymentTransaction` (`backend/billing/models.py`)

| Trường | Kiểu | Ràng buộc / Ý nghĩa |
|---|---|---|
| `id` | PK | Tự tăng |
| `booking` | `ForeignKey('scheduling.Booking')` | `null=True, blank=True, related_name='payment_transactions'` (luôn có khi gắn với lịch hẹn, kể cả trước khi xuất hóa đơn) |
| `invoice` | `ForeignKey(Invoice)` | `null=True, blank=True, related_name='transactions'` (gắn khi trả hóa đơn tại quầy hoặc sau khi tạo prepaid invoice) |
| `provider` | `CharField(20)` | Mặc định `'zalopay'` |
| `app_trans_id` | `CharField(64)` | `unique=True`, format ZaloPay GMT+7: `yymmdd_<B|I><id>_<ts_ms>` |
| `zp_trans_id` | `CharField(64)` | `blank=True`, mã giao dịch trả về từ ZaloPay |
| `amount` | `DecimalField(12, 0)` | Số tiền VND tại thời điểm tạo đơn |
| `order_url` | `TextField` | Link cổng thanh toán ZaloPay |
| `qr_code` | `TextField` | Chuỗi QR đa năng trả về từ `/v2/create` |
| `status` | `CharField(20)` | `pending` / `paid` / `failed` / `expired` |
| `created_by` | `ForeignKey(User)` | `null=True`, người bấm tạo QR (Khách / Lễ tân / Quản lý) |
| `raw_create_response` | `JSONField` | Phản hồi từ `/v2/create` |
| `raw_callback_data` | `JSONField` | Dữ liệu callback hoặc `/v2/query` |
| `paid_at` | `DateTimeField` | `null=True` |
| `created_at`, `updated_at` | `DateTimeField` | Tự động |

---

## 4. THIẾT KẾ API & XỬ LÝ BACKEND

### 4.1 Endpoints (`backend/config/urls.py` & `backend/billing/`)

| Endpoint | Method | Quyền | Chức năng |
|---|---|---|---|
| `/api/v1/bookings/<id>/zalopay/create` | `POST` | `IsAuthenticated` (`receptionist`, `manager`, hoặc `customer` chủ booking) | Kiểm tra booking chưa `cancelled` và chưa có `invoice` `paid`; tạo `PaymentTransaction(booking=booking)`; gọi ZaloPay `/v2/create` với `amount = booking.total_price`; trả `app_trans_id`, `order_url`, `qr_code`. |
| `/api/v1/bookings/<id>/zalopay/query` | `POST` | Như trên | Kiểm tra `/v2/query` cho giao dịch `pending` mới nhất của booking; nếu `return_code == 1` thì tạo/cập nhật `Invoice(status='paid', payment_method='zalopay')` và trả về thông tin booking/invoice mới. |
| `/api/v1/invoices/<id>/zalopay/create` | `POST` | `IsAuthenticated` (`receptionist`, `manager`, hoặc `customer` chủ invoice) | Kiểm tra `invoice.status == 'unpaid'`; tạo `PaymentTransaction(invoice=invoice, booking=invoice.booking)`; gọi ZaloPay `/v2/create` với `amount = invoice.total`; trả `app_trans_id`, `order_url`, `qr_code`. |
| `/api/v1/invoices/<id>/zalopay/query` | `POST` | Như trên | Kiểm tra `/v2/query` cho giao dịch `pending` mới nhất của invoice; nếu `return_code == 1` thì chốt `Invoice = paid`. |
| `/api/v1/payments/zalopay/callback` | `POST` | `authentication_classes = []`, `permission_classes = [AllowAny]` | Webhook Server-to-Server từ ZaloPay; verify `HMAC-SHA256(key2, data)`; chốt giao dịch + tạo/cập nhật `Invoice(status='paid')` idempotent; trả `{"return_code": 1, "return_message": "Success"}`. |

### 4.2 Đồng bộ các Serializer & API hiện có

1. **`BookingSerializer` (`backend/scheduling/views.py`):**
   - `get_invoice(b)` trả thêm `payment_method` (để UI biết ngay đã trả bằng `zalopay` hay chưa).
   - Có thể trả thêm `is_paid`: `bool(inv and inv.status == 'paid')`.
2. **`update_booking` (`backend/scheduling/services.py`):**
   - Chặn sửa đổi `package` / `services` / `pet` nếu `hasattr(booking, 'invoice') and booking.invoice.status == 'paid'`.
3. **`create_invoice` (`backend/billing/services.py`):**
   - Bổ sung nhánh `create_prepaid_invoice(booking, user, method, paid_at)` (hoặc tham số `mark_completed=True` mặc định như cũ, truyền `mark_completed=False` khi tạo từ thanh toán trước) để **không ép đổi `booking.status = 'completed'`** khi mới đặt lịch.
4. **Thống kê (`DashboardView` & `AnalyticsOverviewView`):**
   - Bổ sung `zalopay_count` / `zalopay_total` trong `payment_distribution` (`scheduling/views.py`) và `payment_methods['zalopay']` (`scheduling/analytics_views.py`).
5. **Xuất PDF hóa đơn (`backend/billing/pdf.py`):**
   - Bổ sung nhãn `'Thanh toán online ZaloPay'` khi `payment_method == 'zalopay'`, không in khung nhắc chuyển khoản Vietcombank.

### 4.3 Chuẩn ký MAC & Thông số Sandbox

- **Endpoints Sandbox:** `https://sb-openapi.zalopay.vn/v2/create` và `https://sb-openapi.zalopay.vn/v2/query`.
- **Biến môi trường (`backend/.env`):**
  ```env
  ZALOPAY_APP_ID=2554
  ZALOPAY_KEY1=sdngKKJmqEMzvh5QQcdD2A9XBSKUNaYn
  ZALOPAY_KEY2=trMrHtvjo6myautxDUiAcYsVtaeQ8nhf
  ZALOPAY_ENDPOINT=https://sb-openapi.zalopay.vn/v2
  ZALOPAY_CALLBACK_URL=
  ZALOPAY_REDIRECT_BASE=http://localhost:5173
  ```
- **Redirect URL động theo điểm thanh toán:**
  - Nếu tạo từ Đặt lịch (`booking`): `redirecturl = f"{ZALOPAY_REDIRECT_BASE}/app/lich-hen?zp_return=1&booking_id={booking.id}"`.
  - Nếu tạo từ Hóa đơn (`invoice`): `redirecturl = f"{ZALOPAY_REDIRECT_BASE}/app/hoa-don?zp_return=1&invoice_id={invoice.id}"`.

---

## 5. KẾ HOẠCH KIỂM THỬ

1. **Backend Unit Tests (mock HTTP tới ZaloPay):**
   - Đặt lịch rồi tạo đơn ZaloPay (`/bookings/<id>/zalopay/create`), thanh toán thành công qua callback hoặc `/bookings/<id>/zalopay/query` → kiểm tra `Booking` vẫn giữ trạng thái `pending`/`confirmed`, `Invoice` được tạo ở trạng thái `paid` (`payment_method='zalopay'`).
   - KTV `check-in → start → complete` trên booking đã trả trước → kiểm tra không sinh thêm hóa đơn thứ 2 và giữ nguyên `paid`.
   - Chặn khách `update_booking` đổi dịch vụ/giá khi đã trả trước; kiểm tra hủy lịch đã trả trước không lỗi constraint.
   - Tạo đơn ZaloPay cho hóa đơn `unpaid` tại quầy (`/invoices/<id>/zalopay/create`), thanh toán thành công → `Invoice` chuyển `paid`.
   - Kiểm tra idempotency khi callback/query lặp lại và từ chối callback sai MAC `key2`.
2. **Chạy thử thực tế với Sandbox (`http://localhost:5173`):**
   - **Luồng 1 (Khách đặt lịch online):** Đăng nhập `khach1` → vào *Lịch hẹn* → Đặt lịch → chọn *"Thanh toán ngay bằng QR ZaloPay"* → quét QR trên app **ZaloPay Sandbox** (hoặc bấm mở `order_url` nhập thẻ test `4111111111111111`) → trạng thái tự chuyển *Đã thanh toán*.
   - **Luồng 2 (Thu ngân tại quầy):** Đăng nhập `letan` → vào *Hóa đơn & Thu ngân* → chọn hóa đơn `unpaid` → bấm *Thu tiền* → chọn *QR Code ZaloPay* → khách quét / mở cổng test → tự động chốt `Đã thu tiền (ZaloPay)`.
