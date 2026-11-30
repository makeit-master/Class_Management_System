# ClassFlow

[![ClassFlow CI](https://github.com/makeit-master/Class_Management_System/actions/workflows/classflow.yml/badge.svg?branch=main&event=push)](https://github.com/makeit-master/Class_Management_System/actions/workflows/classflow.yml)

Quản lý lớp, học sinh, giáo viên, ghi danh, điểm danh, lịch học, báo cáo, sổ điểm và nhận xét học sinh.

## Evaluations

Trong **Grades → Evaluations**, giáo viên phụ trách và quản trị viên có thể ghi nhận xét chung cho học sinh, theo buổi học đã hoàn thành trong thời gian ghi danh, hoặc theo một kỳ ghi danh. Khi cần đính chính, dùng **Reverse entry** và ghi lý do. Lịch sử giữ cả nhận xét gốc và bản ghi đính chính. Hồ sơ ghi danh đã thôi học hoặc của học sinh đã lưu trữ chỉ có thể xem.

Điểm cộng đã ghi trước M23.1 hiển thị dưới nhãn **Legacy bonus** và chỉ có thể xem. Các lần đảo điểm cộng trước đây vẫn liên kết với bản ghi gốc. API trả `400` khi gửi `kind: "BONUS"` và `409` khi yêu cầu đảo điểm cộng cũ. API đọc lịch sử vẫn trả `bonusTotal` để tương thích với client cũ. Tab **Academic grades** tiếp tục quản lý sổ điểm và tính điểm trung bình có trọng số độc lập với lịch sử nhận xét.

## Chạy local

1. Dùng Node.js 24 và chạy `npm ci` tại thư mục gốc.
2. Sao chép `apps/api/.env.example` thành `apps/api/.env` và cấu hình PostgreSQL local. Tạo khóa JWT ngẫu nhiên riêng dài ít nhất 32 byte. Sao chép `apps/web/.env.example` khi cần cấu hình Google Sign-In.
3. Khi đã xác nhận `DIRECT_URL` trỏ tới DB local, chạy `npm exec --workspace=@cms/api -- prisma migrate deploy`.
4. Chạy `npm run dev:api` và `npm run dev:web` ở hai terminal. Vite chuyển tiếp `/api` sang API local.

`npm run build --workspace=@cms/api` build API. `npm run build` build web. `npm run lint` kiểm tra web. Xem [hướng dẫn triển khai](docs/deployment.md) để chạy kiểm thử với PostgreSQL riêng và thiết lập staging, CI/CD, production.
