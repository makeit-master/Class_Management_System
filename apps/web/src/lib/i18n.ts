import { useAuth } from "../auth/auth-context";

const vietnamese: Record<string, string> = {
  Dashboard: "Tổng quan",
  Classes: "Lớp học",
  Students: "Học sinh",
  Teachers: "Giáo viên",
  "Student Detail": "Chi tiết học sinh",
  Attendance: "Điểm danh",
  Reports: "Báo cáo",
  Tuition: "Học phí",
  Grades: "Điểm số",
  Schedule: "Lịch học",
  Settings: "Cài đặt",
  Administrator: "Quản trị viên",
  Teacher: "Giáo viên",
  OVERVIEW: "TỔNG QUAN",
  ACADEMIC: "HỌC VỤ",
  Workspace: "Không gian làm việc",
  "School workspace": "Không gian trường học",
  "Main navigation": "Điều hướng chính",
  "Close navigation": "Đóng menu",
  "Open navigation": "Mở menu",
  "Expand sidebar": "Mở rộng thanh bên",
  "Collapse sidebar": "Thu gọn thanh bên",
  "Light Mode": "Giao diện sáng",
  "Dark Mode": "Giao diện tối",
  Logout: "Đăng xuất",
  "Sign out": "Đăng xuất",
  Search: "Tìm kiếm",
  "Search anything...": "Tìm kiếm…",
  "Matching pages": "Trang phù hợp",
  "No matching pages": "Không có trang phù hợp",
  "My profile": "Hồ sơ của tôi",
  "Open user menu": "Mở menu tài khoản",
  "User menu": "Menu tài khoản",
  Notifications: "Thông báo",
  "You do not have permission to access this page.":
    "Bạn không có quyền truy cập trang này.",
  "Access denied": "Truy cập bị từ chối",
  "You do not have permission to view this page.":
    "Bạn không có quyền xem trang này.",
};

export function useLocale() {
  const { user } = useAuth();
  const isVietnamese = user?.language === "vi";
  return {
    locale: isVietnamese ? "vi-VN" : "en-GB",
    t: (english: string, vietnameseText?: string) =>
      isVietnamese
        ? (vietnameseText ?? vietnamese[english] ?? english)
        : english,
  };
}
