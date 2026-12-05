# Sổ Thu Chi

Web app (PWA) quản lý thu chi cá nhân, dựng theo logic của sheet "THÁNG 11 (MAIN)".
Không cần cài thư viện, không có bước build: HTML + CSS + JavaScript thuần.

## Chạy trên máy

```bash
cd so-thu-chi && python3 -m http.server 8766
```

Mở http://localhost:8766. (Mở thẳng file `index.html` sẽ không chạy vì trình duyệt chặn ES module qua `file://`.)

## Dùng trên Android

Mở https://luantranltstudio-commits.github.io/sothuchi/ bằng Chrome → menu ⋮ → **Cài đặt ứng dụng** (hoặc "Thêm vào màn hình chính").
App chạy toàn màn hình, có icon riêng và dùng được khi không có mạng.
Lần đầu mở trên máy mới: **Cài đặt → Nhập sao lưu** (file trong `private/`, thư mục này không đưa lên GitHub).

Dữ liệu lưu riêng trong trình duyệt của từng máy → dùng **Cài đặt → Xuất/Nhập sao lưu** để chuyển dữ liệu.

## Công thức (giống sheet)

| Chỉ số | Cách tính |
|---|---|
| Tổng thu nhập | tổng mọi khoản thu trong tháng |
| Thiết yếu (hạn mức) | tổng khoản chi danh mục *Thiết yếu* |
| Thu nhập khả dụng **X** | (Lương − thiết yếu) + thu nhập ngoài lương |
| Hụt thiết yếu | max(0, thiết yếu − Lương) |
| Ngân sách danh mục | X × % |
| Đã chi danh mục | tổng khoản *đã thanh toán* thuộc danh mục |
| Dòng tiền ròng | tổng thu − tổng đã thanh toán |
| Tích luỹ | dòng tiền ròng ÷ tổng thu |

## Cấu trúc

- `js/calc.js` — toàn bộ công thức (thuần, không đụng giao diện) → thêm chỉ số mới ở đây.
- `js/store.js` — lưu trữ localStorage, cấu hình mặc định, tạo tháng mới.
- `js/app.js` — giao diện, các hộp thoại nhập liệu.
- `css/style.css` — giao diện (tự đổi sáng/tối theo máy).
