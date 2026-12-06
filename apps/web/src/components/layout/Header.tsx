import { useEffect, useRef, useState } from "react";
import {
  Menu,
  Moon,
  Sun,
  Search,
  ChevronDown,
  Settings,
  UserRound,
  LogOut,
} from "lucide-react";

import { useLocale } from "../../lib/i18n";
import { useAuth } from "../../auth/auth-context";
import HeaderNotifications from "./HeaderNotifications";
import { canAccessPage } from "../../auth/permissions";
import type { AuthUser } from "../../auth/auth-api";
import "../../styles/components/layout/Header.css";

type HeaderProps = {
  onOpenNavigation?: () => void;
  onNavigate?: (page: string) => void;
  onLogout: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  savingTheme: boolean;
  user: AuthUser | null;
};

const subtitles: Record<string, string> = {
  "System activity": "Review changes made in ClassFlow.",
  Dashboard: "Here's what's happening at your school today.",
  Classes: "A little structure. A world of possibilities.",
  Students: "Every student, every milestone, all in one place.",
  "Student Detail": "A closer look at your student’s learning journey.",
  Teachers: "Meet the people making a difference.",
  Attendance: "Every day counts. Keep track of who’s here.",
  Reports: "Monthly attendance and tuition at a glance.",
  Tuition: "Invoices and free trials",
  Grades: "Turn progress into possibility.",
  Schedule: "A clear view of the week ahead.",
  Settings: "Make ClassFlow work your way.",
  Login: "Welcome back to ClassFlow.",
};

export function WorkspaceHeading({ pageTitle }: { pageTitle: string }) {
  const { t } = useLocale();
  const title = { Grades: "Gradebook", Reports: "Monthly reports" }[pageTitle] ?? pageTitle;
  return (
    <div className="workspace-heading">
      <h1>{t(title)}</h1>
      <p>{t(subtitles[pageTitle])}</p>
    </div>
  );
}

type OpenMenu = "notifications" | "user" | null;

export default function Header({
  onOpenNavigation,
  onNavigate,
  onLogout,
  isDark,
  onToggleTheme,
  savingTheme,
  user,
}: HeaderProps) {
  const { t } = useLocale();
  const { token } = useAuth();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const matches = Object.keys(subtitles).filter(
    (name) =>
      name !== "Login" &&
      name !== "Student Detail" &&
      canAccessPage(user, name) &&
      [name, t(name)].some((label) =>
        label.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );
  const [openMenu, setOpenMenu] = useState<OpenMenu>(null);

  const popoverRef = useRef<HTMLDivElement>(null);

  const userName = user?.fullName?.trim() || "Teacher";
  const userInitial = Array.from(userName)[0]?.toUpperCase() || "T";
  const userRole = user?.role === "ADMIN" ? t("Administrator") : t("Teacher");

  useEffect(() => {
    if (!openMenu) return;

    const onPointerDown = (event: PointerEvent) => {
      if (!popoverRef.current?.contains(event.target as Node)) {
        setOpenMenu(null);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenu(null);
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openMenu]);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);

  const goTo = (page: string) => {
    setQuery("");
    onNavigate?.(page);
    setOpenMenu(null);
  };

  const handleLogout = () => {
    setOpenMenu(null);
    onLogout();
  };

  return (
    <header className="app-header">
      <div className="header-leading">
        {onOpenNavigation && (
          <button
            type="button"
            className="header-menu-button"
            aria-label={t("Open navigation")}
            onClick={onOpenNavigation}
          >
            <Menu size={22} />
          </button>
        )}
        <span className="header-brand">ClassFlow</span>
      </div>

      <div className="header-actions">
        <div
          className="search-box"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget))
              setQuery("");
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setQuery("");
          }}
        >
          <Search size={18} aria-hidden="true" />
          <input
            ref={search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && query.trim() && matches.length)
                goTo(matches[0]);
            }}
            type="search"
            aria-label={t("Search")}
            placeholder={t("Search anything...")}
          />
          <kbd className="search-shortcut">Ctrl K</kbd>
          {query.trim() && (
            <section className="search-pages" aria-label={t("Matching pages")}>
              {matches.length ? (
                matches.map((name) => (
                  <button type="button" key={name} onClick={() => goTo(name)}>
                    {t(name)}
                  </button>
                ))
              ) : (
                <p>{t("No matching pages")}</p>
              )}
            </section>
          )}
        </div>

        <div className="header-popovers" ref={popoverRef}>
          <button
            className="header-icon-button"
            type="button"
            aria-label={t(isDark ? "Light Mode" : "Dark Mode")}
            disabled={savingTheme}
            onClick={onToggleTheme}
          >
            {isDark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
          </button>
          {user && token && (
            <HeaderNotifications
              key={user.id}
              userId={user.id}
              token={token}
              open={openMenu === "notifications"}
              onToggle={() =>
                setOpenMenu((previous) =>
                  previous === "notifications" ? null : "notifications",
                )
              }
              onNavigate={goTo}
            />
          )}

          {/* User menu */}
          <div className="header-popover-anchor">
            <button
              type="button"
              className="header-user"
              aria-label={t("Open user menu")}
              aria-haspopup="true"
              aria-expanded={openMenu === "user"}
              onClick={() =>
                setOpenMenu((previous) => (previous === "user" ? null : "user"))
              }
            >
              <span className="header-avatar">{userInitial}</span>
              <span className="header-user-name">{userName}</span>
              <ChevronDown size={16} />
            </button>

            {openMenu === "user" && (
              <section
                className="header-dropdown header-user-menu"
                aria-label={t("User menu")}
              >
                <div className="header-user-heading">
                  <strong>{userName}</strong>
                  <small>{userRole}</small>
                </div>

                <button type="button" onClick={() => goTo("Settings")}>
                  <UserRound size={16} />
                  {t("My profile")}
                </button>

                <button type="button" onClick={() => goTo("Settings")}>
                  <Settings size={16} />
                  {t("Settings")}
                </button>

                <button type="button" onClick={handleLogout}>
                  <LogOut size={16} />
                  {t("Sign out")}
                </button>
              </section>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
