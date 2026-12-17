# Zalo ↔ Telegram ↔ WhatsApp Bridge & Order / AI Manager

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D20.11-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.4-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Telegram](https://img.shields.io/badge/Telegram-Forum%20Topics-26A5E4?logo=telegram&logoColor=white)](https://core.telegram.org/bots/api)
[![ExcelJS](https://img.shields.io/badge/Orders-Auto%20Excel%20.xlsx-217346?logo=microsoft-excel&logoColor=white)](#4-thu-thập-đơn-hàng-tự-động--excel--phân-quyền-order)
[![Multi-AI](https://img.shields.io/badge/Multi--AI-Gemini%20%7C%20OpenAI%20%7C%20Groq%20%7C%20OpenRouter-8E75B2)](#5-multi-ai-auto-reply-trả-lời-tự-động-đa-model)

> Hệ thống cầu nối **Zalo ↔ Telegram (Forum Topics)** hai chiều viết bằng TypeScript, tích hợp sẵn **Web Control Panel** quản trị trực quan từ xa, **Module tự động bóc tách Đơn hàng từ Zalo & WhatsApp → Excel (`.xlsx`)** với bộ quy tắc Regex tùy biến không cần sửa code, hệ thống **phân quyền xem & tải báo cáo `/order`** cho nhân sự/kế toán, cùng **Multi-AI Auto-Reply** tự học văn phong & chống lặp câu.

🌐 Tài liệu tiếng Anh (Core Bridge): [README.en.md](README.en.md) · Hướng dẫn Telegram Local Bot API (file lớn 2 GB): [LOCAL_BOT_API_SETUP.vi.md](LOCAL_BOT_API_SETUP.vi.md)

---

## Mục lục

1. [Tính năng nổi bật](#1-tính-năng-nổi-bật)
2. [Kiến trúc hoạt động](#2-kiến-trúc-hoạt-động)
3. [Yêu cầu hệ thống & Chuẩn bị](#3-yêu-cầu-hệ-thống--chuẩn-bị)
4. [Hướng dẫn cài đặt chi tiết](#4-hướng-dẫn-cài-đặt-chi-tiết)
   - [4.1. Cài đặt trên Windows (PC / Mini PC / Windows Server)](#41-cài-đặt-trên-windows-pc--mini-pc--windows-server)
   - [4.2. Cài đặt trên Linux / Ubuntu VPS](#42-cài-đặt-trên-linux--ubuntu-vps)
   - [4.3. Triển khai bằng Docker Compose](#43-triển-khai-bằng-docker-compose)
   - [4.4. Triển khai trên Cloud Container / Botkeep](#44-triển-khai-trên-cloud-container--botkeep)
5. [Bảng điều khiển Web (Web Control Panel) & Đăng nhập 1 chạm](#5-bảng-điều-khiển-web-web-control-panel--đăng-nhập-1-chạm)
6. [Thu thập Đơn hàng tự động → Excel & Phân quyền `/order`](#6-thu-thập-đơn-hàng-tự-động--excel--phân-quyền-order)
7. [Kết nối phụ WhatsApp (Đọc đơn hàng)](#7-kết-nối-phụ-whatsapp-đọc-đơn-hàng)
8. [Multi-AI Auto-Reply (Trả lời tự động thông minh)](#8-multi-ai-auto-reply-trả-lời-tự-động-thông-minh)
9. [Danh sách lệnh Telegram đầy đủ](#9-danh-sách-lệnh-telegram-đầy-đủ)
10. [Bảng tham chiếu biến môi trường (`.env`)](#10-bảng-tham-chiếu-biến-môi-trường-env)
11. [Cấu trúc thư mục dự án](#11-cấu-trúc-thư-mục-dự-án)
12. [Xử lý sự cố thường gặp & Bảo mật](#12-xử-lý-sự-cố-thường-gặp--bảo-mật)

---

## 1. Tính năng nổi bật

### 🔄 Cầu nối Zalo ↔ Telegram Forum Topics 2 chiều
- **Tách biệt từng hội thoại**: Mỗi tin nhắn cá nhân (DM) hoặc nhóm Zalo tự động ánh xạ thành một **Topic riêng** trong Supergroup Telegram.
- **Đầy đủ định dạng**: Đồng bộ hai chiều văn bản, ảnh HD, album nhiều ảnh, video, tài liệu/file đính kèm, tin nhắn thoại (voice), sticker, GIF, bình chọn (poll), danh thiếp.
- **Tương tác gốc**: Hỗ trợ **Reply trích dẫn** chính xác tin nhắn gốc, đồng bộ **thả cảm xúc (Reaction)**, thông báo **thu hồi tin nhắn**, tag `@mention` thành viên trong nhóm Zalo ngay từ Telegram.
- **Đăng nhập linh hoạt**: Hỗ trợ quét mã QR trực tiếp qua Telegram bằng cả **Zalo Web QR (`/login`)** và **Zalo PC App API (`/loginapp`)**, tự lưu phiên và khôi phục khi khởi động lại.

### 🖥️ Web Control Panel & Quản lý tiến trình (Supervisor)
- Quản lý Bật / Tắt / Khởi động lại Bot, tự động chạy lại khi gặp lỗi (`Auto-Restart`), xem trạng thái kết nối dịch vụ & stream Console Log thời gian thực (SSE).
- **Đăng nhập 1 chạm (Magic Link)**: Gõ `/panel` trong chat riêng với Bot để nhận link đăng nhập tự động (dùng 1 lần, tự hết hạn sau 10 phút) — không cần nhớ mật khẩu.
- Hỗ trợ tự cấp link truy cập từ xa qua **Cloudflare Quick Tunnel** (trên PC/VPS) hoặc cấu hình URL cố định **`WEB_PUBLIC_URL`** (trên Cloud Container / Botkeep).

### 📦 Tự động Thu thập Đơn hàng (Zalo + WhatsApp) → Excel (`.xlsx`)
- **Hoạt động độc lập 100% bằng bộ lọc Regex tốc độ cao** — không phụ thuộc API AI, không tốn phí token.
- Tự động nhận diện tin báo đơn (chịu được lỗi gõ sai dấu/sai chính tả nhẹ, ví dụ `xuat kho`, `xuất khô`), bóc tách nhiều mặt hàng trong một tin thành nhiều dòng Excel.
- **Tùy biến toàn diện trên Web Panel**: Tự thêm/xoá/ẩn cột Excel (`A`..`Z`, `AA`..`AZ`), đổi tiêu đề cột (đồng bộ tức thì vào cả file `orders.xlsx` trên ổ đĩa lẫn file xuất `/order`), tạo trường bóc tách Regex riêng (`field.*`), cấu hình từ khóa Reply để **Chốt đơn / Huỷ đơn / Đổi trạng thái / Copy đơn xoá giá chuyển sang nhóm khác**.
- **Tự động cập nhật khi thu hồi tin**: Khách thu hồi tin báo đơn trên Zalo → Bot tự động xoá dòng tương ứng khỏi file Excel và nhật ký.
- **Phân quyền theo dõi đơn (`ORDER_VIEWERS`)**: Cấp toàn quyền tra cứu `/order` theo ngày/tuần/tháng/tất cả, chuyển trang và tải file `.xlsx` cho nhân viên/kế toán qua ID hoặc `@username` ngay trên Web Panel (áp dụng tức thì không cần restart bot), trong khi vẫn khoá chặt các lệnh quản trị cho Admin.

### 🤖 Multi-AI Auto-Reply (Tự học văn phong & Chống lặp tin cũ)
- Hỗ trợ nhiều nhà cung cấp cùng lúc: **Google Gemini, OpenAI, Groq, OpenRouter, hoặc Custom OpenAI-compatible Base URL**.
- **Auto-Fallback đa API Key**: Tự động chuyển sang key/model dự phòng khi key chính hết hạn mức (`429 Quota Exceeded`).
- **Học xưng hô & nhịp chat chủ tài khoản**: Tự động phân tích đại từ xưng hô (`anh/em/chị/bác/mình...`) và độ dài câu từ tin nhắn thật của chủ tài khoản theo từng hội thoại, kết hợp độ trễ gõ phím tự nhiên (`typing` indicator) và bộ lọc chống copy/lặp lại tin nhắn cũ.
- **Kiểm soát phạm vi linh hoạt**: Chọn danh sách Nhóm / DM trực tiếp từ popup trên Panel (không cần mò ID), hỗ trợ chế độ **chỉ trả lời người lạ nhắn riêng** (kèm gửi báo cáo tóm tắt về topic `General`), hoặc bật/tắt nhanh ngay trong từng topic Telegram bằng `/ai on` | `/ai off`.

---

## 2. Kiến trúc hoạt động

```mermaid
flowchart LR
    subgraph Chat["Nguồn Tin Nhắn"]
        Z["Zalo (DM & Nhóm)"]
        W["WhatsApp (Đọc đơn phụ)"]
    end

    subgraph Core["Bot & Web Supervisor (Node.js / TypeScript)"]
        S["Web Panel & Supervisor (:3801)"]
        B["Bridge Engine (zca-js ↔ Telegraf)"]
        O["Order Parser & Excel Engine"]
        A["Multi-AI Auto-Reply Engine"]
    end

    subgraph Out["Đầu Ra & Quản Trị"]
        T["Telegram Supergroup (Forum Topics)"]
        V["Nhân sự được cấp quyền (/order & .xlsx)"]
        E[("data/orders.xlsx & orders.jsonl")]
    end

    Z <-->|"Đồng bộ 2 chiều"| B
    B <-->|"Mỗi hội thoại = 1 Topic"| T
    Z -->|"Tin báo đơn / Reply chốt-huỷ"| O
    W -->|"Tin báo đơn"| O
    O --> E
    E -->|"Tra cứu & Tải Excel"| T
    E -->|"Chat riêng 1-1 với Bot"| V
    Z <-->|"Tự động trả lời theo văn phong"| A
    S <-->|"Quản lý tiến trình & Cấu hình nóng"| B
```

---

## 3. Yêu cầu hệ thống & Chuẩn bị

### Phần mềm cần có
- **Node.js `>= 20.11`** (khuyến nghị Node.js 20 LTS hoặc 22 LTS) và `npm`.
- *(Tuỳ chọn)* **`cloudflared`** nếu chạy trên PC/máy cá nhân và muốn tự động tạo link Web Panel truy cập từ xa qua Cloudflare Quick Tunnel.
- *(Tuỳ chọn)* **Docker & Docker Compose** nếu muốn triển khai bằng container hoặc dùng Telegram Local Bot API để gửi file lớn trên 50 MB (tới 2 GB).

### Chuẩn bị trên Telegram (3 phút)
1. **Tạo Bot mới**: Mở Telegram nhắn [`@BotFather`](https://t.me/BotFather) → gõ `/newbot` → đặt tên và lưu lại **`TG_TOKEN`**.
   - Vào `/mybots` → chọn Bot → **Bot Settings** → **Group Privacy** → chọn **Turn off** (để Bot đọc được tin nhắn trong nhóm).
2. **Tạo nhóm Supergroup bật Topics**:
   - Tạo một nhóm Telegram mới (chỉ gồm bạn và Bot).
   - Vào **Cài đặt nhóm (Edit)** → bật mục **Topics (Chủ đề)**.
   - Thêm Bot vào nhóm và cấp quyền **Admin** (bật đầy đủ quyền **Manage Topics / Quản lý chủ đề**, gửi/xoá/ghim tin nhắn).
3. **Lấy `TG_GROUP_ID`**:
   - Mở nhóm trên [Telegram Web A](https://web.telegram.org/a/) — nhìn thanh địa chỉ dạng `https://web.telegram.org/a/#-1001234567890` thì `TG_GROUP_ID` chính là `-1001234567890` (hoặc thêm bot tạm và gõ `/id` sau khi chạy).

---

## 4. Hướng dẫn cài đặt chi tiết

### 4.1. Cài đặt trên Windows (PC / Mini PC / Windows Server)

```powershell
# 1. Clone dự án về máy
git clone https://github.com/mrleminhtam/zalo-tele-whatsapp-lmt.git
cd zalo-tele-whatsapp-lmt

# 2. Cài đặt thư viện và biên dịch TypeScript
npm install
npm run build

# 3. Tạo file cấu hình .env từ file mẫu
Copy-Item .env.example .env
notepad .env
```

Điền tối thiểu `TG_TOKEN`, `TG_GROUP_ID` và `WEB_UI_PASSWORD` trong file `.env`, lưu lại rồi khởi chạy:

- **Cách 1 — Chạy kèm cửa sổ quản lý (có tự khởi động lại)**:
  Nháy đúp `start-manager.bat` hoặc chạy:
  ```powershell
  npm run manager
  ```
- **Cách 2 — Chạy ngầm hoàn toàn không hiện cửa sổ CMD**:
  Nháy đúp **`start-hidden.vbs`** (hoặc chạy `install-autostart.bat` với quyền Administrator để Bot tự chạy ngầm mỗi khi bật máy Windows; gỡ bỏ bằng `uninstall-autostart.bat`).
- Mở trình duyệt truy cập **`http://localhost:3801`** (hoặc nhắn `/panel` cho Bot trên Telegram để lấy link đăng nhập 1 chạm), sau đó vào nhóm Telegram gõ **`/login`** để quét mã QR Zalo.

> 💡 **Chạy nhiều tài khoản Zalo trên cùng 1 máy**: Chỉ cần copy thư mục dự án ra nhiều bản, đổi `TG_TOKEN`, `TG_GROUP_ID` và `WEB_UI_PORT` (`3801`, `3802`, `3803`, `3804`...) riêng cho từng thư mục.

---

### 4.2. Cài đặt trên Linux / Ubuntu VPS

```bash
git clone https://github.com/mrleminhtam/zalo-tele-whatsapp-lmt.git
cd zalo-tele-whatsapp-lmt

npm ci
npm run build

cp .env.example .env
nano .env
```

Chạy thử với Web Panel Supervisor:

```bash
npm run manager
```

Để chạy nền tự động cùng hệ thống bằng `systemd`, chỉnh đường dẫn trong file `zalo-tg.service` cho khớp thư mục cài đặt rồi kích hoạt:

```bash
sudo cp zalo-tg.service /etc/systemd/system/zalo-tg.service
sudo systemctl daemon-reload
sudo systemctl enable --now zalo-tg
sudo journalctl -u zalo-tg -f
```

---

### 4.3. Triển khai bằng Docker Compose

```bash
cp .env.example .env
nano .env   # Điền TG_TOKEN, TG_GROUP_ID, WEB_UI_PASSWORD (và TG_API_ID, TG_API_HASH nếu dùng Local Bot API)

# Chạy riêng cầu nối chuẩn:
docker compose up -d --build zalo-tg

# Hoặc chạy kèm Telegram Local Bot API (hỗ trợ file tới 2 GB, đặt LOCAL_BOT_API=1 trong .env):
docker compose --profile local-api up -d --build
```

---

### 4.4. Triển khai trên Cloud Container / Botkeep

Khi triển khai lên các nền tảng Node.js Container như **Botkeep** (nơi cấp sẵn 1 địa chỉ domain + port cố định, ví dụ `nodeX.botkeep.cloud:45356`, và container không cài sẵn `cloudflared`):

1. Upload mã nguồn đã build (`dist/`, `templates/`, `package.json`, `package-lock.json`) hoặc pull từ GitHub rồi chạy `npm run build`.
2. Trong tab **Environment** (`.env`), khai báo:
   ```env
   TG_TOKEN=1234567890:AA...
   TG_GROUP_ID=-100...
   TZ=Asia/Ho_Chi_Minh
   WEB_UI_HOST=0.0.0.0
   WEB_UI_PORT=45356
   WEB_UI_PASSWORD=MatKhauQuanTriCuaBan
   WEB_PUBLIC_URL=http://nodeX.botkeep.cloud:45356
   ```
   *(Thay `45356` và `http://nodeX.botkeep.cloud:45356` bằng đúng Address & Port mà host cấp cho container của bạn).*
3. Trong tab **Startup**, đặt lệnh khởi động là:
   ```bash
   node --disable-warning=DEP0205 dist/web/main.js
   ```
4. Bấm **Restart**. Khi đó cả Bot lẫn Web Panel đều chạy song song, và khi bạn nhắn `/panel` cho Bot trên Telegram, Bot sẽ tự gửi link đăng nhập 1 chạm trỏ đúng về `WEB_PUBLIC_URL`.

---

## 5. Bảng điều khiển Web (Web Control Panel) & Đăng nhập 1 chạm

Nhắn riêng lệnh **`/panel`** cho Bot trên Telegram (bằng tài khoản Admin của nhóm bridge):
- Bot trả về **Link đăng nhập 1 chạm** (Magic Token dùng 1 lần trong 10 phút, bấm vào là vào thẳng giao diện quản trị không cần gõ mật khẩu) kèm danh sách địa chỉ LAN/VPN và Cloudflare Tunnel / `WEB_PUBLIC_URL`.
- Gõ `/panel off` để tắt Bot an toàn từ xa, hoặc mở lại link `/panel` để bật lại Bot.

Trên giao diện Web Panel, bạn có thể thao tác trực tiếp mọi tính năng mà **không cần khởi động lại Bot**:
1. **Tiến trình & Dịch vụ**: Theo dõi PID, thời gian chạy, trạng thái kết nối Telegram / Zalo / WhatsApp / Excel và khung log trực tiếp.
2. **Thu thập Đơn hàng → Excel**: Bật/tắt module, giới hạn quyền `/order`, cấp quyền cho tài khoản nhân sự và mở trình thiết kế Form & Quy tắc Đơn.
3. **Kết nối WhatsApp**: Nhập số điện thoại để lấy mã ghép cặp 8 ký tự (Pairing Code) ngay trên trình duyệt.
4. **Multi-AI Auto-Reply**: Quản lý danh sách API Key, test kết nối từng key, chọn chế độ trả lời và tích chọn Nhóm / DM từ danh sách có sẵn.

---

## 6. Thu thập Đơn hàng tự động → Excel & Phân quyền `/order`

### Cấu trúc tin báo đơn mặc định (có thể tùy biến hoàn toàn)
```text
Xuất kho av2-12.11
Sản phẩm mẫu A (10kg/th) x 10th x 17.5
Sản phẩm mẫu B (20kg/th) x 5th x 42
Bsx: 29A 12345 (Công ty ABC)
```
- **Dòng mở đầu**: Chứa từ khóa kích hoạt (mặc định `xuất kho`, cho phép sai số chính tả `0–3` ký tự và danh sách từ loại trừ như `khẩu`), tự tách **Mã kho** (`AV2`) và **Ngày báo đơn** (`12/11`).
- **Các dòng hàng**: Tự tách `Tên mặt hàng`, `Quy cách`, `Số lượng`, `Đơn giá` (mỗi dòng hàng sinh ra 1 dòng trong Excel).
- **Trường Regex tùy chỉnh (`fields`)**: Bóc tách thêm bất kỳ thông tin phụ nào từ toàn tin nhắn (`message`), dòng tiêu đề (`header`) hoặc từng dòng hàng (`item`) — ví dụ trường `sauBienSo` tự lấy tên đơn vị mua xuất hóa đơn nằm sau biển số xe (`(Công ty ABC)` hoặc `- Công ty ABC`) để điền vào cột `G`.
- **Thiết kế cột Excel (`columns`)**:
  - Đổi **Tiêu đề cột**, đổi cột chữ cái (`A`..`AF`...), thêm/xoá cột, hoặc tích **Ẩn cột**.
  - Ngay khi bấm **💾 Lưu & Áp dụng quy tắc**, hệ thống tự động dựng lại tiêu đề & dữ liệu cho cả file `data/orders.xlsx` trên ổ đĩa lẫn file xuất qua lệnh `/order` (vẫn giữ nguyên định dạng các cột kế toán cố định trong `templates/order-template.xlsx`).
  - Có sẵn khu vực **🧪 Test thử bóc tách tin nhắn mẫu** ngay dưới form để xem trước bảng kết quả trước khi lưu.
- **Hành động khi Reply vào tin đơn hàng (`actions`)**:
  - Khi khách hoặc nhân viên Reply vào tin báo đơn với từ khóa như `huỷ` → tự đổi cột Trạng thái thành `Đã huỷ` (không cộng vào tổng sản lượng); Reply `chốt` → đổi thành `Đã chốt`.
  - Tùy chọn tự phản hồi: `Không gửi tin` / `Copy đơn & xoá giá` / `Mẫu tùy chỉnh`, kèm ô **Nhóm nhận (ID)** để tự chuyển tiếp đơn đã chốt sang nhóm kho/điều phối khác.

### Phân quyền `/order` cho nhân sự & kế toán (`ORDER_VIEWERS`)
- Trong ô **Cấp toàn quyền `/order` & tải Excel** trên Web Panel, nhập danh sách **ID số Telegram** hoặc **`@username`** (cách nhau bằng dấu phẩy, ví dụ: `123456789, @ketoan_congty`, hoặc `*` cho tất cả) rồi bấm **💾 Lưu quyền** (có hiệu lực ngay lập tức).
- Người được cấp quyền có thể mở **chat riêng 1-1 với Bot**, bấm **Start** (`/start`) hoặc gõ `/order` để sử dụng **đầy đủ quyền tra cứu như Admin**:
  - Xem báo cáo theo mọi kỳ (`Hôm nay`, `Hôm qua`, `Tuần này`, `Tuần trước`, `Tháng này`, `Tháng trước`, `Năm nay`, `Tất cả`, hoặc khoảng ngày `/order 01.11-15.11`).
  - Bấm nút chuyển trang `◀` / `▶`, bấm **⬇️ Tải Excel** (theo kỳ đang xem), **📥 Excel Tất cả**, hoặc gõ thẳng **`/order excel`** để nhận file `.xlsx` (gồm cả sheet chi tiết & sheet `Tổng hợp` sản lượng theo kho/mặt hàng).
  - Các lệnh quản trị nhạy cảm (`/panel`, `/orderconfig`, `/features`, `/ai`, `/login`) vẫn được khóa chặt chỉ dành cho Admin.
- Người chưa được cấp quyền khi nhắn `/start` hoặc `/id` cho Bot sẽ được hiển thị sẵn mã ID Telegram của họ để gửi cho Admin cấp quyền.

---

## 7. Kết nối phụ WhatsApp (Đọc đơn hàng)

1. Mở Web Panel → mục **💬 Kết nối WhatsApp (Đọc đơn)**.
2. Nhập số điện thoại ở định dạng quốc tế không có dấu `+` (ví dụ: `84901234567`) → bấm **💾 Lưu SĐT** và bật công tắc kích hoạt.
3. Panel sẽ hiển thị **Mã ghép cặp 8 ký tự** → trên điện thoại mở **WhatsApp → Thiết bị liên kết (Linked Devices) → Liên kết bằng số điện thoại** và nhập mã này.
4. Kết nối hoạt động ở chế độ chỉ đọc an toàn, tự động gom các tin báo đơn từ nhóm WhatsApp vào chung file `orders.xlsx` (cột Nguồn ghi rõ `WhatsApp` / `Zalo`).

---

## 8. Multi-AI Auto-Reply (Trả lời tự động thông minh)

Cấu hình trực tiếp tại mục **5. AI Auto-Reply** trên Web Panel:
1. **Thêm một hoặc nhiều API Key** (`gemini`, `openai`, `groq`, `openrouter`, `custom`), chọn key chính và bật **Tự chuyển key dự phòng khi hết quota (429)**, bấm **Test** để kiểm tra phản hồi thực tế.
2. **Thiết lập System Prompt**: Mô tả vai trò, xưng hô hoặc thông tin sản phẩm/dịch vụ cần tư vấn.
3. **Chọn phạm vi trả lời**:
   - **Tin nhắn cá nhân (DM)**: `Tắt` · `Tất cả DM` · `Chỉ người lạ` (tự động đón khách mới nhắn lần đầu và gửi thông báo tóm tắt về topic `General` trên Telegram) · `Danh sách cố định` (bấm **📋 Chọn DM** để tích chọn trực tiếp).
   - **Nhóm (Group)**: `Tắt` · `Tất cả Nhóm` · `Danh sách cố định` (bấm **📋 Chọn Nhóm** để tích chọn tên nhóm từ danh sách đã đồng bộ, kèm tùy chọn *Chỉ trả lời khi được @tag / có từ khóa*).
4. **Tự nhiên như người thật**:
   - Tự lưu và phân tích các tin nhắn thật do chủ tài khoản gửi (từ cả Zalo App lẫn Telegram Topic) để học đại từ xưng hô & độ ngắn gọn theo từng hội thoại, tuyệt đối không lưu nhầm tin của chính AI.
   - Tích hợp kiểm tra độ tương đồng từ vựng & cụm 5 từ liên tiếp để **chặn đứng việc copy/lặp lại tin nhắn cũ**, kết hợp gộp tin nhắn liên tiếp (debounce), hiệu ứng `đang soạn tin...` trên Zalo và tự hủy trả lời nếu chủ tài khoản vừa trực tiếp nhắn tin.

---

## 9. Danh sách lệnh Telegram đầy đủ

| Lệnh | Quyền | Mô tả |
| :--- | :---: | :--- |
| `/login` hoặc `/loginweb` | Admin | Tạo mã QR đăng nhập Zalo Web ngay trong Telegram |
| `/loginapp` | Admin | Tạo mã QR đăng nhập qua giao thức Zalo PC App |
| `/panel` | Admin | Nhận link đăng nhập Web Control Panel 1 chạm qua tin nhắn riêng (`/panel off` để tắt Bot) |
| `/setup` | Admin | Mở trình hướng dẫn cài đặt nhanh bằng nút bấm trên Telegram |
| `/features` | Admin | Bật/tắt nhanh các module mở rộng (Thu thập Đơn hàng, WhatsApp) |
| `/ai [on\|off]` | Admin | Xem trạng thái hoặc bật/tắt AI Auto-Reply (gõ trong 1 Topic cụ thể để bật/tắt riêng cho nhóm/DM đó; gõ ở `General` để bật/tắt toàn cục) |
| `/order` | Admin / Viewer / Group | Xem thống kê đơn hàng hôm nay kèm bộ nút chọn kỳ, phân trang & tải Excel |
| `/order <kỳ>` | Admin / Viewer / Group | Lọc theo kỳ: `homqua`, `tuan`, `tuantruoc`, `thang`, `thangtruoc`, `nam`, `all`, `12.11`, `01.11-15.11`, `thang 10`, `nam 2026` |
| `/order excel [kỳ]` | Admin / Viewer / Group | Xuất và gửi trực tiếp file Excel `.xlsx` (mặc định toàn bộ đơn hàng `all`) |
| `/orderconfig` | Admin | Xem, test thử (`/orderconfig test ...`), tải/nạp file `order-rules.json` hoặc khôi phục quy tắc đơn hàng bằng lệnh |
| `/id` | Tất cả | Hiển thị mã User ID và `@username` Telegram của bạn |

---

## 10. Bảng tham chiếu biến môi trường (`.env`)

| Biến | Bắt buộc | Mặc định | Ý nghĩa |
| :--- | :---: | :---: | :--- |
| `TG_TOKEN` | **Có** | — | Bot Token lấy từ `@BotFather` |
| `TG_GROUP_ID` | **Có** | — | ID Supergroup Telegram đã bật Topics (dạng `-100...`) |
| `TZ` | Khuyến nghị | Hệ thống | Múi giờ báo cáo ngày/tháng (khuyến nghị `Asia/Ho_Chi_Minh`) |
| `DATA_DIR` | Không | `./data` | Thư mục lưu dữ liệu runtime |
| `ZALO_CREDENTIALS_PATH` | Không | `./credentials.json` | Đường dẫn lưu phiên đăng nhập Zalo |
| `WEB_UI_HOST` | Không | `0.0.0.0` | Địa chỉ bind của Web Control Panel |
| `WEB_UI_PORT` | Không | `3801` | Cổng HTTP của Web Control Panel |
| `WEB_UI_PASSWORD` | Khuyến nghị | *(trống)* | Mật khẩu đăng nhập Web Panel & tạo Magic Link `/panel` |
| `WEB_TUNNEL_ENABLED` | Không | `1` | Tự mở Cloudflare Quick Tunnel nếu máy có `cloudflared` |
| `WEB_PUBLIC_URL` | Không | *(trống)* | URL công khai cố định của Web Panel (dùng cho Botkeep / VPS) |
| `ORDER_EXCEL_ENABLED` | Không | `1` | Bật (`1`) / Tắt (`0`) tự động thu thập đơn hàng vào Excel |
| `ORDER_ADMIN_ONLY` | Không | `0` | `1` = Chỉ Admin & `ORDER_VIEWERS` mới dùng được `/order` trong nhóm |
| `ORDER_VIEWERS` | Không | *(trống)* | Danh sách ID hoặc `@username` được cấp toàn quyền `/order` & tải Excel |
| `WHATSAPP_ENABLED` | Không | `0` | Bật (`1`) / Tắt (`0`) kết nối phụ đọc đơn WhatsApp |
| `WHATSAPP_PHONE` | Không | *(trống)* | Số điện thoại ghép cặp WhatsApp (vd `84901234567`) |
| `GEMINI_API_KEY` | Không | *(trống)* | API Key mặc định cho Gemini Auto-Reply |
| `LOCAL_BOT_API` | Không | `0` | Đặt `1` nếu dùng Telegram Local Bot API Server |

---

## 11. Cấu trúc thư mục dự án

```text
zalo-tele-whatsapp-lmt/
├── src/
│   ├── index.ts              # Điểm vào tiến trình Bot Bridge chính
│   ├── config.ts             # Đọc & kiểm tra biến môi trường
│   ├── store.ts              # Lưu trữ ánh xạ Topic, tin nhắn, cache người dùng & reaction
│   ├── ai/
│   │   └── provider.ts       # Multi-AI Auto-Reply, học văn phong & bộ lọc chống lặp câu
│   ├── features/
│   │   ├── config.ts         # Cấu hình nóng (features.json) & phân quyền ORDER_VIEWERS
│   │   └── runtime.ts        # Quản lý vòng đời các module mở rộng
│   ├── orders/
│   │   ├── parser.ts         # Bóc tách tin báo đơn & trường Regex tùy biến
│   │   ├── rules.ts          # Schema, kiểm tra hợp lệ & nạp nóng order-rules.json
│   │   ├── excel.ts          # Ghi/xoá/đổi trạng thái/dựng lại orders.xlsx & xuất báo cáo
│   │   ├── report.ts         # Tổng hợp sản lượng, phân trang báo cáo Telegram
│   │   ├── commands.ts       # Lệnh /order, /orderconfig, /ai & xử lý nút bấm inline
│   │   └── wire.ts           # Kết nối lệnh ẩn /panel, /start, /id vào Telegraf
│   ├── telegram/             # Xử lý sự kiện chiều Telegram → Zalo & /setup wizard
│   ├── zalo/                 # Xử lý sự kiện chiều Zalo → Telegram, QR Login & App API
│   ├── whatsapp/             # Kết nối phụ WhatsApp đọc đơn hàng
│   └── web/                  # Web Control Panel, Supervisor, Magic Link & Cloudflare Tunnel
├── templates/
│   └── order-template.xlsx   # File mẫu định dạng bảng kê Excel đầu ra
├── tests/                    # Bộ unit test kiểm thử toàn diện
├── data/                     # Thư mục trống lưu dữ liệu runtime (đã chặn trong .gitignore)
├── .env.example              # File mẫu cấu hình môi trường
├── start-manager.bat         # Script khởi chạy kèm Auto-Restart trên Windows
├── start-hidden.vbs          # Script chạy ngầm không hiện cửa sổ trên Windows
├── install-autostart.bat     # Cài tự khởi động ngầm cùng Windows
├── Dockerfile                # Cấu hình đóng gói Docker container
└── docker-compose.yml        # Chạy kèm Telegram Local Bot API
```

---

## 12. Xử lý sự cố thường gặp & Bảo mật

- **Không mở được file `data/orders.xlsx` hoặc lỗi ghi file trên Windows**: Đảm bảo bạn không mở giữ khoá file `data/orders.xlsx` trực tiếp bằng Microsoft Excel trong lúc Bot đang ghi đơn mới — hãy tải bản báo cáo bất cứ lúc nào bằng lệnh `/order excel` hoặc nút **⬇️ Tải Excel** trên Telegram (đọc từ nhật ký `orders.jsonl` nên không bao giờ bị khoá file).
- **Bot không nhận được tin nhắn thường trong nhóm Telegram**: Kiểm tra lại trong `@BotFather` đã **Turn off Group Privacy** chưa, và Bot đã được thăng quyền **Admin** có quyền **Manage Topics** trong Supergroup chưa.
- **Bảo mật dữ liệu**:
  - Tuyệt đối **không chia sẻ hoặc đưa lên Git** các file `.env`, `credentials.json`, `app-session.json` và thư mục `data/` (tất cả đã được chặn tự động trong `.gitignore`).
  - Luôn đặt `WEB_UI_PASSWORD` mạnh khi mở cổng Web Panel ra Internet hoặc sử dụng Cloudflare Tunnel.
