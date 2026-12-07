[![ClassFlow CI](https://github.com/makeit-master/Class_Management_System/actions/workflows/classflow.yml/badge.svg?branch=main&event=push)](https://github.com/makeit-master/Class_Management_System/actions/workflows/classflow.yml)
![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vite 8](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?logo=express&logoColor=white)
![Prisma](https://img.shields.io/badge/Prisma-2D3748?logo=prisma&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)

![Vercel](https://img.shields.io/badge/Web-Vercel-000000?logo=vercel&logoColor=white)
![Render](https://img.shields.io/badge/API-Render-46E3B7?logo=render&logoColor=black)
![Supabase](https://img.shields.io/badge/Database-Supabase-3ECF8E?logo=supabase&logoColor=black)

# ClassFlow — Hệ thống quản lý lớp học

Chạy ClassFlow trên máy để quản lý lớp học, học viên, giáo viên, ghi danh, lịch học, điểm danh, báo cáo và điểm học tập.

## Yêu cầu

- Cài Git và Node.js 24 (kèm npm).
- Khởi động PostgreSQL trên máy và tạo một cơ sở dữ liệu dành riêng cho ClassFlow.

## Chạy trên máy

Chạy các lệnh sau từ thư mục gốc của repo, trừ khi có hướng dẫn khác.

### 1. Tải mã nguồn và cài thư viện

```bash
git clone https://github.com/makeit-master/Class_Management_System.git
cd Class_Management_System
npm ci
```

### 2. Cấu hình API

Sao chép mẫu cấu hình thành `apps/api/.env`:

```bash
cp apps/api/.env.example apps/api/.env
```

Mở `apps/api/.env` và cập nhật các biến sau:

| Biến              | Giá trị cần cấu hình                                                                  |
| ----------------- | ------------------------------------------------------------------------------------- |
| `DATABASE_URL`    | Chuỗi kết nối đến PostgreSQL cục bộ mà API dùng khi chạy.                             |
| `DIRECT_URL`      | Chuỗi kết nối trực tiếp đến cơ sở dữ liệu cục bộ mà Prisma dùng để áp dụng migration. |
| `AUTH_JWT_SECRET` | Khóa bí mật ngẫu nhiên dài ít nhất 32 byte. Dùng khóa riêng cho từng môi trường.      |
| `PORT`            | Cổng API. Giữ `3000` để khớp với cấu hình proxy mặc định của Vite.                    |

Bạn có thể tạo khóa bằng lệnh sau rồi dán kết quả vào `AUTH_JWT_SECRET`:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Không commit `apps/api/.env` hoặc thông tin kết nối thật lên Git.

### 3. Áp dụng migration

Xác nhận `DIRECT_URL` trỏ đến cơ sở dữ liệu **cục bộ**, không phải staging hoặc production. Sau đó chạy:

```bash
npm exec --workspace=@cms/api -- prisma migrate deploy
```

Khi lệnh hoàn tất mà không báo lỗi, cơ sở dữ liệu đã được cập nhật hoặc không còn migration nào cần áp dụng.

### 4. Khởi động API và ứng dụng web

Trong terminal thứ nhất, chạy API:

```bash
npm run dev:api
```

Trong terminal thứ hai, chạy ứng dụng web:

```bash
npm run dev:web
```

Mở địa chỉ `Local` mà Vite in ra, sau đó vào `/login`. Lệnh `npm run dev` chỉ khởi động ứng dụng web, không khởi động API.

### 5. Kiểm tra kết nối giữa web và API

Khi chưa đăng nhập, mở `/api/auth/me` trên **cùng địa chỉ Vite**. Phản hồi HTTP `401 Unauthorized` là kết quả mong đợi: yêu cầu đã đến được API, nhưng chưa có phiên đăng nhập.

- Nếu Vite báo không kết nối được, kiểm tra terminal API và xác nhận API đang nghe ở cổng `3000`.
- Nếu bạn đổi cổng API, đặt `CLASSFLOW_API_PROXY_TARGET` trong môi trường của terminal chạy Vite rồi khởi động lại Vite.
- Nếu migration báo lỗi kết nối, kiểm tra PostgreSQL đang chạy và đối chiếu thông tin trong `DIRECT_URL`.

## Tính năng

- **Quản lý lớp học:** Quản lý học viên, giáo viên, ghi danh và lịch học.
- **Điểm danh và báo cáo:** Ghi nhận chuyên cần và xem báo cáo.
- **Nhận xét học viên:** Trong **Grades → Evaluations**, quản trị viên và giáo viên được phân công có thể ghi nhận xét chung, gắn nhận xét với một buổi học đã hoàn thành trong thời gian ghi danh, hoặc gắn với một kỳ ghi danh. Khi cần điều chỉnh, dùng **Reverse entry** và nhập lý do; hệ thống giữ cả bản ghi gốc lẫn bản ghi điều chỉnh. Nếu học viên đã rút khỏi lớp hoặc hồ sơ học viên đã được lưu trữ, bạn chỉ có thể xem lịch sử.
- **Điểm học tập:** Dùng **Academic grades** để quản lý điểm và điểm trung bình có trọng số, độc lập với nhận xét. Điểm thưởng từ trước M23.1 vẫn hiển thị dưới tên **Legacy bonus** và chỉ có thể xem.

## Cấu trúc repo

ClassFlow dùng npm workspaces để quản lý ứng dụng web, API và gói dùng chung trong cùng một repo.

| Thư mục           | Nội dung                                                        |
| ----------------- | --------------------------------------------------------------- |
| `apps/web`        | Ứng dụng web dùng React, TypeScript và Vite.                    |
| `apps/api`        | API dùng Express và TypeScript, truy cập PostgreSQL qua Prisma. |
| `packages/shared` | Gói mã dùng chung trong repo.                                   |

## Kiểm thử và build

Chạy các lệnh sau từ thư mục gốc. Xem [hướng dẫn triển khai](docs/deployment.md) trước khi chạy các bài kiểm thử cần PostgreSQL.

| Lệnh                                 | Mục đích                                |
| ------------------------------------ | --------------------------------------- |
| `npm run test:regression:attendance` | Chạy kiểm thử hồi quy cho điểm danh.    |
| `npm run test:e2e`                   | Chạy kiểm thử đầu cuối bằng Playwright. |
| `npm run test:e2e:ui`                | Mở giao diện tương tác của Playwright.  |
| `npm run lint`                       | Kiểm tra lint cho ứng dụng web.         |
| `npm run build`                      | Build ứng dụng web.                     |
| `npm run build --workspace=@cms/api` | Build API.                              |

## Tùy chọn: Đăng nhập Google và triển khai

Đăng nhập bằng Google không bắt buộc để khởi động hệ thống trên máy. Nếu bật tính năng này, đặt `GOOGLE_CLIENT_ID` của API và `VITE_GOOGLE_CLIENT_ID` của ứng dụng web thành cùng một Client ID.

Xem [hướng dẫn triển khai](docs/deployment.md) để cấu hình Vercel cho ứng dụng web, Render cho API và Supabase cho PostgreSQL, cũng như quy trình phát hành lên staging và production bằng GitHub Actions.
