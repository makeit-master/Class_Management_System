import { useState, type FormEvent } from "react";
import { ChevronRight, LockKeyhole, Sun, UserRound } from "lucide-react";
import { useAuth } from "../../auth/auth-context";
import { useLocale } from "../../lib/i18n";
import { appearancePalettes, type AppearancePalette } from "../../lib/appearance";
import { ApiError } from "../../lib/api-client";
import { changePasswordRequest } from "../../auth/auth-api";
import "../../styles/features/settings/Settings.css";

const tabs = [
  { id: "profile", message: "Profile", icon: UserRound },
  { id: "security", message: "Security", icon: LockKeyhole },
  { id: "appearance", message: "Appearance", icon: Sun },
] as const;

type Notice = { kind: "success" | "error"; message: string };

type SettingsPageProps = {
  palette: AppearancePalette;
  onPaletteChange: (palette: AppearancePalette) => void;
};

export default function SettingsPage({ palette, onPaletteChange }: SettingsPageProps) {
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
        message: "Passwords must match.",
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
        message: "Changes saved.",
      });
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      if (tab === "security" && status === 403) {
        setNotice({
          kind: "error",
          message: "Current password is incorrect.",
        });
      } else if (tab === "security" && status === 400) {
        setNotice({
          kind: "error",
          message: "Use a different password with at least 12 characters and at most 72 UTF-8 bytes.",
        });
      } else if (tab === "security" && status === 409) {
        setNotice({
          kind: "error",
          message: "Password change is unavailable. Sign in again or contact your administrator.",
        });
      } else if (status === 429) {
        setNotice({
          kind: "error",
          message: "Too many attempts. Try again later.",
        });
      } else {
        setNotice({
          kind: "error",
          message: "Could not save changes. Check your entries and try again.",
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
          aria-label={t("Settings sections")}
        >
          {tabs.map(({ id, message, icon: Icon }) => (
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
              <Icon size={18} /> {t(message)}
              <ChevronRight size={15} className="settings-page__nav-arrow" />
            </button>
          ))}
        </nav>
        <div className="settings-page__main">
          <section className="settings-page__card">
            <header className="settings-page__section-heading">
              <h3>{t(active.message)}</h3>
            </header>
            <form key={tab} onSubmit={submit}>
              <div className="settings-page__form-grid">
                {tab === "profile" && (
                  <>
                    <label>
                      {t("Full name")}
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
                      {t("Email address")}
                      <input value={user.email} readOnly />
                    </label>
                    <label>
                      {t("Role")}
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
                      {t("Current password")}
                      <input
                        name="currentPassword"
                        type="password"
                        autoComplete="current-password"
                        maxLength={1024}
                        required
                      />
                    </label>
                    <label>
                      {t("New password")}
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
                      {t("Confirm new password")}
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
                      )}
                    </p>
                  </>
                )}
                {tab === "appearance" && (
                  <>
                    <label>
                      {t("Language")}
                      <select
                        name="language"
                        defaultValue={user.language ?? "en"}
                      >
                        <option value="en">English</option>
                        <option value="vi">Tiếng Việt</option>
                      </select>
                    </label>
                    <label>
                      {t("Theme")}
                      <select name="theme" defaultValue={user.theme ?? "dark"}>
                        <option value="dark">{t("Dark")}</option>
                        <option value="light">{t("Light")}</option>
                      </select>
                    </label>
                    <fieldset className="settings-page__palettes settings-page__full">
                      <legend>{t("Color palette")}</legend>
                      <div className="settings-page__palette-grid">
                        {appearancePalettes.map(({ id, label }) => (
                          <button
                            className="settings-page__palette"
                            key={id}
                            type="button"
                            aria-pressed={palette === id}
                            onClick={() => onPaletteChange(id)}
                          >
                            <span className="settings-page__palette-preview" data-palette={id} aria-hidden="true">
                              <i /><i /><i />
                            </span>
                            {t(label)}
                          </button>
                        ))}
                      </div>
                      <small>{t("Color palette is saved in this browser.")}</small>
                    </fieldset>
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
                    ? t("Saving…")
                    : tab === "security"
                      ? t("Change password")
                      : t("Save changes")}
                </button>
              </div>
            </form>
            {notice && (
              <p
                className="settings-page__notice"
                role={notice.kind === "error" ? "alert" : "status"}
              >
                {t(notice.message)}
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
