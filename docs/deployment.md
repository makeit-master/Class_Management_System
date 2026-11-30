# Triển khai ClassFlow

## Kiến trúc

Vercel phục vụ frontend Vite đã build. Quy tắc đầu tiên trong cấu hình đóng gói chuyển tiếp `/api` đến Render bằng HTTPS. Các URL giao diện dùng SPA fallback. Browser giữ cùng origin nên Express không cần mở CORS. Render chạy Express trên Node 24 và sử dụng PostgreSQL Supabase qua một pool nhỏ cho mỗi tiến trình.

| Phương án | Chi phí, khởi động và giới hạn | Tác động đến ứng dụng |
|---|---|---|
| Vercel Functions | Hobby trong hạn mức, chỉ dành cho mục đích cá nhân phi thương mại. Fluid Compute giới hạn tối đa 300 giây trên Hobby và payload 4,5 MB. Cold start và số instance thay đổi theo lưu lượng. | Hỗ trợ Express và monorepo nhưng cần kiểm tra lại lifecycle Prisma, giới hạn kết nối theo instance và rate limiter khi scale. |
| Render Web Service | Free ngủ sau 15 phút và có thể mất khoảng một phút để thức. Gói trả phí hoạt động liên tục. Tác vụ API phải giữ thời gian phản hồi ngắn. | Chạy trực tiếp lệnh start của Express, hỗ trợ root monorepo, health check và triển khai theo SHA từ CI. Dùng Free để thử staging nếu hạn mức phù hợp. |
| Railway | Free có 1 USD tài nguyên/tháng và ngủ khi rảnh. Hobby bắt đầu từ 5 USD/tháng với 5 USD usage. | Chạy Express lâu dài và hỗ trợ monorepo. CI có thể gọi CLI/API. Chi phí thực tế phụ thuộc vận hành. |

Tham khảo [Vercel Hobby](https://vercel.com/docs/plans/hobby), [Vercel Functions](https://vercel.com/docs/functions/limitations), [Render Free](https://render.com/docs/free), [Render pricing](https://render.com/pricing), [Railway pricing](https://docs.railway.com/pricing/plans) và [Supabase Prisma](https://supabase.com/docs/guides/database/prisma).

## 1. Chuẩn bị DB và môi trường

- Dùng dự án Supabase tách biệt cho staging và production. Các preview dùng chung API staging, vì vậy chỉ dùng tài khoản và dữ liệu thử. CI dùng PostgreSQL container ngắn hạn.
- Trên Supabase mở **Connect**. Với Express chạy lâu dài, ưu tiên **Session pooler** khi host cần IPv4. Dùng kết nối direct khi mạng hỗ trợ. Cấu hình TLS xác thực máy chủ theo hướng dẫn Supabase, ví dụ CA đi kèm và chế độ xác minh phù hợp với driver `pg`. Mỗi instance API có tối đa 5 kết nối từ pool local.
- `DATABASE_URL` thuộc môi trường runtime API và dùng vai trò runtime giới hạn. `DIRECT_URL` chỉ dùng trong job build để Prisma generate hoặc trong phiên migration được duyệt. Dùng URL placeholder khi generate và URL direct hoặc session pooler của vai trò migration khi deploy migration. Bảo đảm role API đọc/ghi được các bảng cần dùng. Bảng `EvaluationEntry` bật RLS, nên kiểm tra quyền của role runtime đó riêng trên staging. Đừng cấp quyền cho các role công khai của Supabase.
- Đặt `AUTH_JWT_SECRET` ngẫu nhiên và riêng cho từng môi trường. Google Sign-In dùng cùng Google client ID ở `GOOGLE_CLIENT_ID` trên API và `VITE_GOOGLE_CLIENT_ID` lúc build web. Trong Google Cloud Console, thêm origin HTTPS staging ổn định và production vào **Authorized JavaScript origins**. Preview URL ngẫu nhiên có thể dùng đăng nhập bằng mật khẩu.
- Nếu dùng xác minh email, đặt `REGISTRATION_PUBLIC_URL` thành URL frontend cố định của đúng môi trường. Cấu hình `REGISTRATION_EMAIL_WEBHOOK` và `REGISTRATION_EMAIL_WEBHOOK_SECRET` trên API. Web chỉ nhận Google client ID công khai.
- Giữ `TRUST_PROXY_HOPS=0` hoặc để trống cho đến khi xác minh chuỗi ingress theo mục 6.

## 2. Tạo dịch vụ Render và project Vercel

1. Trong Render tạo hai **Web Services** từ cùng repo, branch `main`, root thư mục repo và Node 24. Chọn **Auto-Deploy → Off**. Nếu màn hình tạo bắt đầu deploy ngay, chỉ tạo staging sau khi đã chuẩn bị DB staging. Hoãn việc tạo production đến khi được phê duyệt.
2. Build command dùng `npm ci --include=dev && npm exec --workspace=@cms/api -- prisma generate && npm run build --workspace=@cms/api`. Start command dùng `npm run start --workspace=@cms/api`. Health check path là `/api/health/ready`. Render cấp `PORT`. Đặt `NODE_ENV=production`, các biến runtime ở trên và `DIRECT_URL` placeholder cho bước generate. Ghi lại service ID cùng HTTPS origin.
3. Trong Vercel giữ project production đã có và dùng project riêng cho staging/preview. Root directory là repo, Node 24, install `npm ci`, build `npm run build`, output `apps/web/dist`. Vô hiệu triển khai qua Git trong project hoặc ngắt liên kết Git để Actions là nguồn duy nhất phát hành. `vercel.json` cũng tắt Git deployment. Giữ deployment hiện hành đến khi release đã nghiệm thu.
4. Lấy project ID và org/team ID từ **Project Settings** và tạo token riêng theo quyền tối thiểu cho từng môi trường ở **Account Settings → Tokens**. Nếu bật Deployment Protection, tạo **Protection Bypass for Automation** cho smoke test, rồi lưu bí mật trong GitHub Environment tương ứng.

## 3. GitHub CI/CD

Trong **Settings → Environments**, tạo `preview`, `staging` và `production`. Giới hạn staging/production cho `main`, và bật required reviewers cho production nếu gói hỗ trợ. Ở **Settings → Rules → Rulesets** yêu cầu `regression` và `postgres` trước khi merge.

| Nơi đặt | Tên |
|---|---|
| Variables của từng Environment | `API_ORIGIN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `VERCEL_CLI_VERSION` (phiên bản CLI chính xác dạng x.y.z), `VITE_GOOGLE_CLIENT_ID` nếu dùng |
| Variables của staging/production | `RENDER_SERVICE_ID` |
| Variable của staging/production | `WEB_ORIGIN` trỏ đúng tên miền ổn định của project Vercel tương ứng |
| Secrets của từng Environment | `VERCEL_TOKEN`, `VERCEL_AUTOMATION_BYPASS_SECRET` nếu dùng Deployment Protection |
| Secrets của staging/production | `RENDER_API_KEY` |
| Repository Variables | `ENABLE_PREVIEWS`, `ENABLE_PRODUCTION`, `ENABLE_AUTO_PRODUCTION`, mặc định chưa đặt |

Workflow chạy trên PR và trên các nhánh có push. Chỉ main có thể phát hành staging hoặc production. Hai job build/lint, test mock, Playwright mock và migrate + concurrency M21 trên container Postgres đều phải qua trước release. Xem báo cáo ở tab Actions. PR từ fork chỉ chạy kiểm thử. PR nội bộ có preview nếu `ENABLE_PREVIEWS=true`, trỏ tới Render staging. Preview không triển khai backend theo từng nhánh. Target staging phát hành lên domain chính của project Vercel staging riêng để Google OAuth và xác minh email có URL ổn định.

Sau khi migrate DB staging và thiết lập dịch vụ, chạy **Actions → ClassFlow → Run workflow → staging** trên main. Actions triển khai chính xác SHA đã kiểm thử lên Render, kiểm tra API readiness rồi mới phát hành frontend và thử SPA fallback, API rewrite, quyền truy cập chưa đăng nhập. Nếu staging pass, bật preview và kiểm tra PR nội bộ. Chỉ sau khi được duyệt, đặt `ENABLE_PRODUCTION=true` và chạy thủ công target production trên main. Bật `ENABLE_AUTO_PRODUCTION=true` khi quy trình thủ công đã chạy ổn định và production đã có cơ chế phê duyệt phù hợp.

## 4. Migration và rollback

- Chạy migration tách riêng trước khi phát hành backend có schema mới. Trên staging, đặt `DIRECT_URL` qua biến môi trường an toàn, kiểm tra lại project và DB rồi chạy `npm exec --workspace=@cms/api -- prisma migrate status` và `npm exec --workspace=@cms/api -- prisma migrate deploy`.
- Production cần bản sao lưu hoặc điểm phục hồi được xác nhận, kết quả migrate staging cùng SHA và phê duyệt trước khi chạy hai lệnh trên từ pipeline hoặc máy quản trị. Chạy bằng vai trò migration. Không seed test, reset, dùng `db push` hoặc chạy lệnh migration bằng URL lấy từ PR.
- Nếu App lỗi sau phát hành, tạm dừng auto release, mở Vercel **Deployments** để khôi phục frontend đã chạy ổn và Render **Events** để rollback backend tương thích với schema đang có. Lưu lại cả hai SHA trước khi release. Kiểm tra readiness và quyền truy cập lại sau rollback. Khôi phục DB đi theo quy trình riêng vì restore có thể làm mất dữ liệu phát sinh kể từ lần sao lưu.

## 5. Nghiệm thu và xử lý lỗi

- Trên production chỉ kiểm tra đọc. Xác minh frontend, refresh, `/api/health`, `/api/health/ready` và API từ chối request chưa đăng nhập.
- Trên staging dùng tài khoản ADMIN và TEACHER riêng. Thử đăng nhập, đăng xuất, Google nếu bật, token hết hạn, phân quyền lớp và các luồng lớp, học sinh, giáo viên, ghi danh, điểm danh, báo cáo, lịch, điểm, nhận xét và thưởng. Tạo/sửa/xóa chỉ với dữ liệu staging.
- API trả HTML thì kiểm tra `API_ORIGIN` và thứ tự rewrite. Liveness OK nhưng readiness 503 thì kiểm tra TLS/role/pool và migration M23. Google lỗi tùy origin thì so lại ID lúc build, audience ở API và origin đăng ký. Render Free lỗi ngay request đầu thì thử lại sau khi service thức. Với 429 bất thường, xác minh chain proxy và cách rate limiter nhận diện client.

Readiness trực tiếp đòi HTTP 200 với JSON `status: "ready"`. Smoke qua Vercel kiểm tra thêm `/login` trả HTTP 200 với `id="root"` và `/api/auth/me` trả HTTP 401 với JSON `success: false`. Preview dùng URL của deployment vừa tạo. Staging và production dùng `WEB_ORIGIN`. Khi Vercel bật Deployment Protection, dùng secret bypass của GitHub Environment tương ứng.

Mỗi endpoint có tối đa bốn lần thử, timeout 30 giây mỗi lần và khoảng nghỉ 2, 4, 8 giây. Smoke retry lỗi kết nối tạm thời và HTTP 408, 502, 503, 504. Riêng Preview retry HTTP 404 với `x-vercel-error: DEPLOYMENT_NOT_FOUND` và HTTP 303 với `x-vercel-error: DEPLOYMENT_NOT_READY_REDIRECTING`. `/login` và readiness qua URL Preview mới cũng retry HTTP 404 thiếu mã lỗi Vercel và có response không khai báo kiểu JSON. Chính sách này bao phủ sự cố [lần 1 của Preview #5](https://github.com/makeit-master/Class_Management_System/actions/runs/46403565571/job/141796958698), khi CLI báo `Ready` rồi smoke nhận 404 trong vòng nửa giây. Log cũ thiếu URL của request lỗi, header và body. Lần 2 cùng SHA tạo URL Preview khác và pass, nên thời điểm phát hành là một giả thuyết, chưa xác nhận được nguồn trả 404.

HTTP 404 JSON, mã lỗi route xác định, lỗi quyền truy cập và response sai điều kiện pass làm job fail ngay. Hết số lần thử, job fail và log giữ URL, HTTP status (hoặc `none`), số lần thử và lý do. Dùng các thông tin này để đối chiếu với deployment trong Vercel.

## 6. Xác minh địa chỉ client trước khi bật proxy trust

Gói `.vercel/output` chuyển `/api` từ Vercel đến public origin Render. Workflow cũng gọi thẳng Render qua `API_ORIGIN` để kiểm tra readiness. [Log Preview #5](https://github.com/makeit-master/Class_Management_System/actions/runs/46403565571) xác nhận Preview dùng Render staging. [Render](https://render.com/articles/how-render-handles-ddos-attacks) mô tả ingress công khai qua Cloudflare và Render load balancer. Với 0 hop, [Express](https://expressjs.com/en/guide/behind-proxies.html) lấy IP của socket peer. Người dùng đi qua cùng peer có thể dùng chung lượt đăng nhập. Test SEC-10 tái hiện hành vi này và xác nhận Express bỏ qua header định danh IP do client gửi khi chạy với 0 hop.

Trước khi chọn chính sách mới, lấy quan sát phía API staging cho cả đường qua Vercel, đường trực tiếp đến Render và đường private nếu service có ingress private. Từ hai mạng độc lập, đối chiếu socket peer, danh sách `X-Forwarded-For` mà Express nhận và hop nào do từng proxy kiểm soát. Xác nhận qua cấu hình hoặc quan sát phía ingress rằng proxy xoá hay ghi đè header do client tự gửi ở đúng ranh giới. Dùng log nội bộ nếu cần quan sát và giới hạn lưu IP thô. Các response công khai và log CI hiện có chỉ xác nhận tuyến ngoài, nên chưa đủ để đặt số hop hoặc xác minh Vercel có bảo toàn địa chỉ client khi rewrite tới Render.

Chỉ bật chính sách theo IP đã được chứng minh trên mọi tuyến ingress, gồm cả tuyến ngắn nhất. Nếu các tuyến khác nhau về số hop, ưu tiên ràng buộc nguồn proxy đáng tin cậy và dùng danh tính do gateway xác thực, hoặc áp dụng rate limit tại gateway có địa chỉ client xác thực và kiểm soát đường truy cập thẳng vào API. Nghiệm thu trên staging với hai mạng có quota độc lập, header do client tự khai không đổi quota, và request đăng nhập vượt giới hạn vẫn được chặn. Bộ đếm hiện lưu trong tiến trình, nên cần bộ đếm dùng chung khi scale lên nhiều instance.
