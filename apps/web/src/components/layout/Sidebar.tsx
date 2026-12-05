import { useState } from "react";
import {
  X,
  Sparkles,
  ArrowUpRight,
  CalendarDays,
  BookOpen,
  UsersRound,
  GraduationCap,
  CheckCheck,
  TrendingUp,
  BarChart3,
  Settings,
  LogOut,
  Moon,
  Sun,
  PanelLeftClose,
  PanelLeftOpen,
  LayoutDashboard,
  History,
  ReceiptText,
} from "lucide-react";

import { useLocale } from "../../lib/i18n";
import { canAccessPage } from "../../auth/permissions";
import type { AuthUser } from "../../auth/auth-api";

import "./Sidebar.css";

type SidebarProps = {
  activePage: string;
  onClose?: () => void;
  onNavigate: (page: string) => void;
  isDark: boolean;
  onToggleTheme: () => void;
  onLogout: () => void;
  user: AuthUser | null;
};

const groups = [
  {
    title: "OVERVIEW",
    items: [
      { label: "Dashboard", icon: LayoutDashboard },
      { label: "System activity", icon: History },
      { label: "Classes", icon: BookOpen },
      { label: "Students", icon: UsersRound },
      { label: "Teachers", icon: GraduationCap },
    ],
  },
  {
    title: "ACADEMIC",
    items: [
      { label: "Attendance", icon: CheckCheck },
      { label: "Reports", icon: BarChart3 },
      { label: "Tuition", icon: ReceiptText },
      { label: "Grades", icon: TrendingUp },
      { label: "Schedule", icon: CalendarDays },
    ],
  },
];

export default function Sidebar({
  activePage,
  onClose,
  onNavigate,
  isDark,
  onToggleTheme,
  onLogout,
  user,
}: SidebarProps) {
  const { t } = useLocale();
  const [collapsed, setCollapsed] = useState(false);

  // Authenticated user information
  const userName = user?.fullName?.trim() || "Teacher";

  const userInitial = Array.from(userName)[0]?.toUpperCase() || "T";

  const userRole = user?.role === "ADMIN" ? t("Administrator") : t("Teacher");

  // Filter navigation according to RBAC permissions
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => canAccessPage(user, item.label)),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <aside
      className={`sidebar ${collapsed ? "sidebar--collapsed" : ""}`}
      aria-label={t("Main navigation")}
    >
      {/* Brand */}
      <div className="sidebar-logo">
        <div className="logo-icon">
          <GraduationCap size={26} strokeWidth={1.8} />
        </div>

        <span className="sidebar-label sidebar-brand">
          ClassFlow<span className="brand-dot">.</span>
        </span>

        <button
          type="button"
          className="sidebar-collapse"
          onClick={onClose ?? (() => setCollapsed((previous) => !previous))}
          title={collapsed ? t("Expand sidebar") : t("Collapse sidebar")}
          aria-label={
            onClose
              ? t("Close navigation")
              : collapsed
                ? t("Expand sidebar")
                : t("Collapse sidebar")
          }
          aria-expanded={!collapsed}
        >
          {onClose ? (
            <X size={17} />
          ) : collapsed ? (
            <PanelLeftOpen size={17} />
          ) : (
            <PanelLeftClose size={17} />
          )}
        </button>
      </div>

      <div className="sidebar-profile">
        <GraduationCap size={21} aria-hidden="true" />
        <div className="profile-info sidebar-label">
          <strong>{t("School workspace")}</strong>
          <span>
            {t(
              user?.role === "ADMIN"
                ? "Administrator access"
                : "Teacher access",
            )}
          </span>
        </div>
      </div>

      {/* Role-based navigation */}
      <nav className="sidebar-nav" aria-label={t("Pages")}>
        {visibleGroups.map((group) => (
          <div className="menu-section" key={group.title}>
            <p className="menu-section-title">
              {collapsed ? "· · ·" : t(group.title)}
            </p>

            {group.items.map(({ label, icon: Icon }) => (
              <button
                type="button"
                key={label}
                title={collapsed ? t(label) : undefined}
                aria-label={t(label)}
                aria-current={activePage === label ? "page" : undefined}
                className={`sidebar-item ${
                  activePage === label ? "active" : ""
                }`}
                onClick={() => onNavigate(label)}
              >
                <Icon size={20} strokeWidth={1.65} aria-hidden="true" />

                <span className="sidebar-label">{t(label)}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>

      {/* Bottom actions */}
      <div className="sidebar-bottom">
        <div className="sidebar-help sidebar-label">
          <Sparkles size={18} />
          <strong>{t("A little help goes a long way.")}</strong>
          <p>{t("We’re here for your school.")}</p>
          <button
            type="button"
            onClick={() =>
              window.alert(
                t("Please contact your school administrator for help."),
              )
            }
          >
            {t("Visit help center")} <ArrowUpRight size={14} />
          </button>
        </div>
        {/* Theme toggle */}
        <button
          type="button"
          className="sidebar-item"
          onClick={onToggleTheme}
          title={
            collapsed ? (isDark ? t("Light Mode") : t("Dark Mode")) : undefined
          }
          aria-label={isDark ? t("Light Mode") : t("Dark Mode")}
        >
          {isDark ? <Sun size={18} /> : <Moon size={18} />}

          <span className="sidebar-label">
            {isDark ? t("Light Mode") : t("Dark Mode")}
          </span>
        </button>

        {canAccessPage(user, "Settings") && (
          <button
            type="button"
            className={`sidebar-item ${
              activePage === "Settings" ? "active" : ""
            }`}
            onClick={() => onNavigate("Settings")}
            title={collapsed ? t("Settings") : undefined}
            aria-label={t("Settings")}
          >
            <Settings size={18} />

            <span className="sidebar-label">{t("Settings")}</span>
          </button>
        )}

        {/* User profile */}
        <div
          className="sidebar-account"
          title={collapsed ? `${userName} · ${userRole}` : undefined}
        >
          <div className="profile-avatar">{userInitial}</div>

          <div className="profile-info sidebar-label">
            <strong>{userName}</strong>
            <span>{userRole}</span>
          </div>
          <button
            type="button"
            className="sidebar-collapse"
            onClick={onLogout}
            aria-label={t("Logout")}
            title={t("Logout")}
          >
            <LogOut size={17} />
          </button>
        </div>
      </div>
    </aside>
  );
}
