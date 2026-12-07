import { setBrowserLanguage, useLocale } from "../../lib/i18n";
import { readPalette, savePalette } from "../../lib/appearance";
import { confirmNavigation } from "../../lib/unsaved-changes";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import SystemActivityPage from "../../features/activity/SystemActivityPage";
import DashboardPage from "../../features/dashboard/DashboardPage";
import ClassesPage from "../../features/classes/ClassesPage";
import StudentsPage from "../../features/students/StudentsPage";
import TeachersPage from "../../features/teachers/TeachersPage";
import SessionListPage from "../../features/attendance/SessionListPage";
import TuitionPage from "../../features/tuition/TuitionPage";
import ReportsPage from "../../features/reports/ReportsPage";
import SchedulePage from "../../features/schedule/SchedulePage";
import GradesPage from "../../features/grades/GradesPage";
import SettingsPage from "../../features/settings/SettingsPage";

import { canAccessPage } from "../../auth/permissions";
import { useAuth } from "../../auth/auth-context";

import Sidebar from "./Sidebar";
import Header, { WorkspaceHeading } from "./Header";

const mobileLayout = window.matchMedia("(max-width: 760px)");
function subscribeToLayout(listener: () => void) {
  mobileLayout.addEventListener("change", listener);
  return () => mobileLayout.removeEventListener("change", listener);
}

type AppLayoutProps = {
  children: ReactNode;
};

export default function AppLayout({ children }: AppLayoutProps) {
  const [palette, setPalette] = useState(readPalette);
  const [activePage, setActivePage] = useState("Dashboard");
  const [studentDetail, setStudentDetail] = useState(false);
  const [themeError, setThemeError] = useState(false);
  const [savingTheme, setSavingTheme] = useState(false);

  const mobile = useSyncExternalStore(
    subscribeToLayout,
    () => mobileLayout.matches,
  );
  const drawer = useRef<HTMLDialogElement>(null);
  const { user, logout, updateAccount } = useAuth();
  const { t, locale, language } = useLocale();
  const isDark = user?.theme !== "light";

  useEffect(() => {
    const previous = document.documentElement.lang;
    document.documentElement.lang = locale.slice(0, 2);
    return () => {
      document.documentElement.lang = previous;
    };
  }, [locale]);

  useEffect(() => {
    setBrowserLanguage(language);
  }, [language]);

  const handleNavigate = (page: string) => {
    if (!canAccessPage(user, page)) {
      window.alert(t("You do not have permission to access this page."));
      return;
    }

    if (page !== activePage && !confirmNavigation()) return;
    drawer.current?.close();
    if (page !== activePage) setStudentDetail(false);
    setActivePage(page);
  };

  const handleToggleTheme = async () => {
    if (savingTheme) return;
    setSavingTheme(true);
    setThemeError(false);
    try {
      await updateAccount({ theme: isDark ? "light" : "dark" });
    } catch {
      setThemeError(true);
    } finally {
      setSavingTheme(false);
    }
  };

  const handleLogout = () => {
    if (!confirmNavigation()) return;
    logout();
  };

  const renderPage = () => {
    if (!canAccessPage(user, activePage)) {
      return (
        <section role="alert" className="dashboard-placeholder">
          <h2>{t("Access denied")}</h2>
          <p>{t("You do not have permission to view this page.")}</p>
        </section>
      );
    }

    switch (activePage) {
      case "Dashboard":
        return <DashboardPage navigate={handleNavigate} />;

      case "System activity":
        return <SystemActivityPage />;

      case "Classes":
        return <ClassesPage />;

      case "Students":
        return <StudentsPage onDetailChange={setStudentDetail} />;

      case "Teachers":
        return <TeachersPage />;

      case "Attendance":
        return <SessionListPage />;

      case "Reports":
        return <ReportsPage />;

      case "Tuition":
        return <TuitionPage />;

      case "Grades":
        return <GradesPage />;

      case "Schedule":
        return <SchedulePage />;

      case "Settings":
        return (
          <SettingsPage
            palette={palette}
            onPaletteChange={(next) => {
              setPalette(next);
              savePalette(next);
            }}
          />
        );

      default:
        return children;
    }
  };

  const sidebar = (
    <Sidebar
      onClose={mobile ? () => drawer.current?.close() : undefined}
      activePage={activePage}
      onNavigate={handleNavigate}
      onLogout={handleLogout}
      user={user}
    />
  );
  return (
    <div className={`app-container ${isDark ? "dark-theme" : "light-theme"}`} data-palette={palette}>
      {mobile ? (
        <dialog
          ref={drawer}
          className="navigation-drawer"
          aria-label={t("Workspace navigation")}
          onClick={(event) => {
            if (event.target === event.currentTarget) drawer.current?.close();
          }}
        >
          {sidebar}
        </dialog>
      ) : (
        sidebar
      )}

      <div className="app-main">
        <Header
          onOpenNavigation={
            mobile ? () => drawer.current?.showModal() : undefined
          }
          onNavigate={handleNavigate}
          onLogout={handleLogout}
          isDark={isDark}
          onToggleTheme={handleToggleTheme}
          savingTheme={savingTheme}
          user={user}
        />

        <main className="main-content">
          {activePage !== "Dashboard" && (
            <WorkspaceHeading
              pageTitle={
                activePage === "Students" && studentDetail
                  ? "Student Detail"
                  : activePage
              }
            />
          )}
          {themeError && <p role="alert">{t("Could not save the theme.")}</p>}
          {renderPage()}
        </main>
      </div>
    </div>
  );
}
