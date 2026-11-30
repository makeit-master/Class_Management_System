# M24.2 · Nền tảng dữ liệu hóa đơn học phí

## Kiến trúc hiện tại

ClassFlow dùng Prisma Client sinh trong `apps/api/generated/prisma` và adapter `@prisma/adapter-pg`. Express dùng `DATABASE_URL` khi chạy. Prisma Migrate dùng `DIRECT_URL`. M19.4 đang tính báo cáo ước tính từ attendance và `ClassTuitionRate`. Migration M24.2 chỉ bổ sung schema. Attendance vẫn có `PRESENT` và `ABSENT`, còn lịch sử ghi danh nằm trong `EnrollmentPeriod`.

Migration `20261130170000_tuition_invoice_foundation` thêm sáu bảng, bốn enum và ba unique index hỗ trợ FK tổng hợp trên hai bảng có sẵn. SQL chạy trong một transaction và không có backfill. Việc xây index trên `Enrollment` và `ClassSession` có thể chặn ghi trong lúc migration chạy trên DB lớn.

## Mô hình và bảo đảm ở PostgreSQL

| Bảng                     | Quan hệ và dữ liệu                                                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TuitionInvoice`         | Một học sinh, một kỳ, snapshot tên và mã học sinh, tổng VND, các actor audit, mã giảm giá dự kiến ở draft, phiên bản và dấu vân tay tính toán, quan hệ thay thế. |
| `InvoiceItem`            | Một lớp và enrollment thực tế trong hóa đơn. Lưu tên lớp, tháng hiệu lực, đơn giá có thể null, số buổi và tiền dòng.                                             |
| `InvoiceSessionSnapshot` | Một buổi trong một dòng hóa đơn. Lưu thời gian, loại tính tiền, số tiền và đúng free trial nếu có.                                                               |
| `FreeTrial`              | Một lần chỉ định cho một enrollment và session cùng lớp. Lưu lý do, override, người tạo và các trường thu hồi.                                                   |
| `DiscountCode`           | Mã chuẩn hóa duy nhất, giá trị decimal chính xác, hiệu lực, hạn mức và audit tạo/cập nhật.                                                                       |
| `DiscountRedemption`     | Tối đa một lần dùng mã trên mỗi hóa đơn. Lưu học sinh, snapshot mã, loại và giá trị, số tiền, thời điểm áp và hoàn lượt.                                         |

- Partial unique index giữ tối đa một bản `DRAFT` hoặc `FINALIZED` cho mỗi học sinh và tháng, và một free trial chưa thu hồi cho mỗi cặp enrollment/session. Số hóa đơn, lớp trên hóa đơn, buổi trên dòng và mã giảm giá cũng có unique index. Index redemption theo `(discountCodeId, status, studentId)` hỗ trợ đếm hạn mức đã dùng.
- FK tổng hợp buộc học sinh và lớp của dòng khớp invoice/enrollment, buộc session cùng lớp và buộc trial khớp đúng enrollment/session. FK dùng `RESTRICT` cho cả sửa khóa và xóa. Bản thay thế phải cùng học sinh và tháng, trỏ đến bản đã void trước thời điểm tạo, và mỗi bản cũ có tối đa một bản thay trực tiếp.
- CHECK kiểm tra định dạng tháng, phương trình tiền, số buổi, cặp tháng/đơn giá, hình dạng snapshot miễn phí, cửa sổ hiệu lực, giá trị/giới hạn giảm giá và metadata vòng đời. Tổng bằng 0 hợp lệ. Nếu draft thiếu đơn giá, null trên item biểu thị thiếu cấu hình. Tiền dòng 0 là giá trị tạm. Trigger chặn chốt khi item thiếu đơn giá và có số buổi tính phí hoặc có snapshot tính phí.
- Trigger chỉ cho tạo invoice ở `DRAFT`, chốt rồi void với lý do và đóng băng dữ liệu tài chính sau khi chốt. Chi tiết chỉ sửa khi draft và mỗi lần sửa tăng `draftRevision`, đồng thời ghi vào hàng invoice để cạnh tranh cùng khóa với finalization. Xóa invoice, free trial và redemption bị từ chối bằng trigger. Free trial chỉ được thu hồi một lần. Redemption phải khớp số tiền và thời điểm chốt, và chỉ được reverse một lần theo thời điểm void. Thay đổi mã hay thu hồi free trial về sau giữ nguyên các snapshot đã chốt.
- Các lựa chọn lưu trữ gồm UUID PostgreSQL cho sáu model mới, khóa TEXT cho tham chiếu bảng cũ, `BIGINT` cho tổng tiền, `INTEGER` cho đơn giá theo buổi tương thích bảng giá, và `DECIMAL(24,4)` cho giá trị discount. Mã lưu dạng ASCII hoa `A–Z`, chữ số, gạch nối hoặc gạch dưới. Biên hiệu lực được thiết kế theo `validFrom <= thời điểm < validUntil` với null là không giới hạn. Giữ thời gian UTC theo quy ước Prisma. Dùng `prisma migrate deploy` để áp dụng cả CHECK, trigger và RLS. `db push` chỉ phản ánh phần có trong Prisma schema.

## Quyền database cho milestone sau

`docs/deployment.md` quy định vai trò runtime giới hạn và vai trò migration riêng. Migration EvaluationEntry bật RLS và giữ ledger riêng tư. Repo không khai báo tên role runtime thực tế hoặc danh sách grant/policy của staging. Cần xác nhận các mục đó bằng catalog ở staging trước khi cấp quyền cho service hóa đơn.

Migration bật RLS trên sáu bảng, thu hồi quyền bảng của `PUBLIC` và các role Data API Supabase nếu tồn tại, và chưa tạo policy runtime. Role migration cần quyền sở hữu thích hợp trên bảng hiện có để thêm index và quyền tạo object trong schema. Trước khi mở tính năng, kiểm tra quyền theo role thực tế bằng `pg_default_acl`, `pg_policies`, `pg_roles.rolbypassrls`, ownership, memberships và quyền hiệu lực. Runtime cần kết nối DB, `USAGE` schema, quyền đọc các nguồn attendance/rate/enrollment và quyền sau khi các service tương ứng được triển khai.

| Bảng                                              | Quyền cho vai trò Express                                               |
| ------------------------------------------------- | ----------------------------------------------------------------------- |
| `TuitionInvoice`                                  | `SELECT, INSERT, UPDATE`. Trigger chi tiết tăng revision trên bảng này. |
| `InvoiceItem`, `InvoiceSessionSnapshot`           | `SELECT, INSERT, UPDATE, DELETE`. Trigger chặn chỉnh/xóa sau khi chốt.  |
| `FreeTrial`, `DiscountCode`, `DiscountRedemption` | `SELECT, INSERT, UPDATE`. Dùng thu hồi, ngừng hoạt động hoặc reverse.   |

Vai trò runtime nên là non-owner và `NOBYPASSRLS`, được cấp policy theo vai trò và từng lệnh tương ứng, gồm `USING`/`WITH CHECK` khi áp dụng. Các trigger dùng quyền của vai trò gọi và cần policy đọc/ghi tương ứng khi truy vấn bảng liên quan. Giữ quyền `TRUNCATE`, quyền sở hữu và các thao tác quản trị ở vai trò riêng. Express chịu trách nhiệm phân quyền theo người dùng, vì DB runtime dùng chung một role cho các request. ADMIN thao tác sổ và TEACHER chỉ đọc trial thuộc lớp được giao. Bảo đảm `anon`, `authenticated`, `service_role` không thừa hưởng quyền truy cập qua vai trò khác. Quyền staging/production cần được nghiệm thu bằng vai trò runtime thực tế trước khi triển khai service.

Tham khảo [Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api) và [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security).

## Hợp đồng cho các service sau

- Xác định kỳ theo múi giờ nghiệp vụ. Đọc attendance `PRESENT` của session `COMPLETED` trong các kỳ enrollment lịch sử, kể cả học sinh đã archive hoặc enrollment đã drop. Xác minh giá hiệu lực, exemption và toàn bộ tập snapshot. Kiểm đếm session theo loại, tổng tiền snapshot và tổng tiền item so với invoice. Khoảng trống attendance hoặc tập snapshot thiếu cần được xử lý theo workflow nghiệp vụ.
- Dùng enrollment làm điểm khóa theo học sinh/lớp khi chỉ định hoặc tiêu thụ free trial. Kiểm tra lịch sử tiêu thụ của buổi `COMPLETED`/`PRESENT`, phân biệt revoke trước khi tiêu thụ và thao tác sau khi chốt. Khóa và quy tắc override phải bao phủ các đường ghi attendance/session liên quan. Trial chỉ định chưa đồng nghĩa đã tiêu thụ, và số lượt không được suy từ mỗi hóa đơn thay thế như một lần tiêu thụ mới.
- Chốt trong một transaction. Khóa invoice và so revision của draft đã duyệt, tạo lại SHA-256 từ nguồn tính toán canonical và yêu cầu review nếu lệch. Dùng isolation hoặc khóa phối hợp với các thao tác ghi dữ liệu nguồn để tránh phantom và race. Lưu hash/thời điểm tính sau khi hoàn tất sửa các item/snapshot, đọc revision DB mới nhất và xử lý retry khi deadlock hoặc serialization failure.
- Khóa hàng discount code trước khi đọc, tái kiểm tra hiệu lực và đếm redemption `APPLIED` theo cả hai hạn mức. Cùng transaction, chốt invoice và ghi redemption, kể cả khi mã hợp lệ cho mức giảm 0. Khi void, reverse redemption trong cùng transaction. M24.2 xác minh metadata khi có bản ghi redemption. Service bảo đảm invoice đã áp mã luôn có redemption và void luôn hoàn lượt nếu đã dùng mã.
- Tính free trial trước giảm giá, dùng số nguyên VND và exact decimal. Làm tròn phần trăm đến VND gần nhất, nửa VND làm tròn lên, rồi giới hạn mức giảm theo subtotal. Validate precision trước khi ghi decimal để tránh PostgreSQL làm tròn đầu vào quá bốn chữ số lẻ. Dùng `BigInt` ở service và serial hóa tiền thành chuỗi thập phân tại API.
- Khi đổi hóa đơn, khóa invoice cũ, kiểm tra quyền và dùng unique index xử lý tạo đồng thời. Tương lai cần kiểm soát giao dịch thanh toán chưa giải quyết trước khi void. Giữ free trial là `PRESENT` trong báo cáo điểm danh và loại khỏi buổi tính tiền trong báo cáo hóa đơn sau này.
