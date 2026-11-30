# ClassFlow

[![ClassFlow CI](https://github.com/makeit-master/Class_Management_System/actions/workflows/classflow.yml/badge.svg?branch=main&event=push)](https://github.com/makeit-master/Class_Management_System/actions/workflows/classflow.yml)

Quản lý lớp, học sinh, giáo viên, ghi danh, điểm danh, lịch học, báo cáo, sổ điểm và điểm thưởng.

## Chạy local

1. Dùng Node.js 24 và chạy `npm ci` tại thư mục gốc.
2. Sao chép `apps/api/.env.example` thành `apps/api/.env` và cấu hình PostgreSQL local. Tạo khóa JWT ngẫu nhiên riêng dài ít nhất 32 byte. Sao chép `apps/web/.env.example` khi cần cấu hình Google Sign-In.
3. Khi đã xác nhận `DIRECT_URL` trỏ tới DB local, chạy `npm exec --workspace=@cms/api -- prisma migrate deploy`.
4. Chạy `npm run dev:api` và `npm run dev:web` ở hai terminal. Vite chuyển tiếp `/api` sang API local.

`npm run build --workspace=@cms/api` build API. `npm run build` build web. `npm run lint` kiểm tra web. Xem [hướng dẫn triển khai](docs/deployment.md) để chạy kiểm thử với PostgreSQL riêng và thiết lập staging, CI/CD, production.
