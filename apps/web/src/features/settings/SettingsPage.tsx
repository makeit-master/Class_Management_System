import { useState, type FormEvent } from "react";
import { ChevronRight, LockKeyhole, Sun, UserRound } from "lucide-react";
import { useAuth } from "../../auth/auth-context";
import { useLocale } from "../../lib/i18n";
import { ApiError } from "../../lib/api-client";
import { changePasswordRequest } from "../../auth/auth-api";
import "./Settings.css";

const tabs = [
  { id: "profile", en: "Profile", vi: "Hồ sơ", icon: UserRound },
  { id: "security", en: "Security", vi: "Bảo mật", icon: LockKeyhole },
  { id: "appearance", en: "Appearance", vi: "Giao diện", icon: Sun },
] as const;

type Notice = { kind: "success" | "error"; en: string; vi: string };

export default function SettingsPage() {
  const { user, token, updateAccount, passwordChanged } = useAuth();
  const { t } = useLocale();
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("profile");
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);
  if (!user || !token) return null;

  const active = tabs.find((item) => item.id === tab)!;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = (key: string) => String(data.get(key) ?? "");
    setNotice(undefined);
    if (tab === "security" && read("newPassword") !== read("confirmPassword")) {
      setNotice({
        kind: "error",
        en: "Passwords must match.",
        vi: "Mật khẩu xác nhận không khớp.",
      });
      return;
    }
    setBusy(true);
    try {
      if (tab === "profile") {
        await updateAccount({ fullName: read("fullName") });
      } else if (tab === "appearance") {
        await updateAccount({
          language: read("language") === "vi" ? "vi" : "en",
          theme: read("theme") === "light" ? "light" : "dark",
        });
      } else {
        await changePasswordRequest(
          token,
          read("currentPassword"),
          read("newPassword"),
        );
        passwordChanged();
        return;
      }
      setNotice({
        kind: "success",
        en: "Changes saved.",
        vi: "Đã lưu thay đổi.",
      });
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      if (tab === "security" && status === 403) {
        setNotice({
          kind: "error",
          en: "Current password is incorrect.",
          vi: "Mật khẩu hiện tại không đúng.",
        });
      } else if (tab === "security" && status === 400) {
        setNotice({
          kind: "error",
          en: "Use a different password with at least 12 characters and at most 72 UTF-8 bytes.",
          vi: "Hãy dùng mật khẩu khác, dài ít nhất 12 ký tự và tối đa 72 byte UTF-8.",
        });
      } else if (tab === "security" && status === 409) {
        setNotice({
          kind: "error",
          en: "Password change is unavailable. Sign in again or contact your administrator.",
          vi: "Chưa thể đổi mật khẩu. Hãy đăng nhập lại hoặc liên hệ quản trị viên.",
        });
      } else if (status === 429) {
        setNotice({
          kind: "error",
          en: "Too many attempts. Try again later.",
          vi: "Bạn đã thử quá nhiều lần. Hãy thử lại sau.",
        });
      } else {
        setNotice({
          kind: "error",
          en: "Could not save changes. Check your entries and try again.",
          vi: "Không thể lưu. Hãy kiểm tra thông tin rồi thử lại.",
        });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="settings-page">
      <div className="settings-page__layout">
        <nav
          className="settings-page__nav"
          aria-label={t("Settings sections", "Các mục cài đặt")}
        >
          {tabs.map(({ id, en, vi, icon: Icon }) => (
            <button
              key={id}
              type="button"
              disabled={busy}
              className={`settings-page__nav-btn ${tab === id ? "is-active" : ""}`}
              aria-current={tab === id ? "page" : undefined}
              onClick={() => {
                setTab(id);
                setNotice(undefined);
              }}
            >
              <Icon size={18} /> {t(en, vi)}
              <ChevronRight size={15} className="settings-page__nav-arrow" />
            </button>
          ))}
        </nav>
        <div className="settings-page__main">
          <section className="settings-page__card">
            <header className="settings-page__section-heading">
              <h3>{t(active.en, active.vi)}</h3>
            </header>
            <form key={tab} onSubmit={submit}>
              <div className="settings-page__form-grid">
                {tab === "profile" && (
                  <>
                    <label>
                      {t("Full name", "Họ và tên")}
                      <input
                        name="fullName"
                        autoComplete="name"
                        defaultValue={user.fullName}
                        minLength={2}
                        maxLength={120}
                        required
                      />
                    </label>
                    <label>
                      {t("Email address", "Địa chỉ email")}
                      <input value={user.email} readOnly />
                    </label>
                    <label>
                      {t("Role", "Vai trò")}
                      <input
                        value={t(
                          user.role === "ADMIN" ? "Administrator" : "Teacher",
                        )}
                        readOnly
                      />
                    </label>
                  </>
                )}
                {tab === "security" && (
                  <>
                    <label>
                      {t("Current password", "Mật khẩu hiện tại")}
                      <input
                        name="currentPassword"
                        type="password"
                        autoComplete="current-password"
                        maxLength={1024}
                        required
                      />
                    </label>
                    <label>
                      {t("New password", "Mật khẩu mới")}
                      <input
                        name="newPassword"
                        type="password"
                        autoComplete="new-password"
                        minLength={12}
                        maxLength={72}
                        required
                      />
                    </label>
                    <label>
                      {t("Confirm new password", "Xác nhận mật khẩu mới")}
                      <input
                        name="confirmPassword"
                        type="password"
                        autoComplete="new-password"
                        minLength={12}
                        maxLength={72}
                        required
                      />
                    </label>
                    <p className="settings-page__full">
                      {t(
                        "Use at least 12 characters. Changing the password signs you out on all devices.",
                        "Dùng ít nhất 12 ký tự. Đổi mật khẩu sẽ đăng xuất trên mọi thiết bị.",
                      )}
                    </p>
                  </>
                )}
                {tab === "appearance" && (
                  <>
                    <label>
                      {t("Language", "Ngôn ngữ")}
                      <select
                        name="language"
                        defaultValue={user.language ?? "en"}
                      >
                        <option value="en">English</option>
                        <option value="vi">Tiếng Việt</option>
                      </select>
                    </label>
                    <label>
                      {t("Theme", "Chủ đề")}
                      <select name="theme" defaultValue={user.theme ?? "dark"}>
                        <option value="dark">{t("Dark", "Tối")}</option>
                        <option value="light">{t("Light", "Sáng")}</option>
                      </select>
                    </label>
                  </>
                )}
              </div>
              <div className="settings-page__footer">
                <button
                  className="settings-page__primary"
                  type="submit"
                  disabled={busy}
                >
                  {busy
                    ? t("Saving…", "Đang lưu…")
                    : tab === "security"
                      ? t("Change password", "Đổi mật khẩu")
                      : t("Save changes", "Lưu thay đổi")}
                </button>
              </div>
            </form>
            {notice && (
              <p
                className="settings-page__notice"
                role={notice.kind === "error" ? "alert" : "status"}
              >
                {t(notice.en, notice.vi)}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
