import { useEffect } from "react";
import { useLocale } from "./i18n";

const blockers = new Set<() => boolean>();

// The app uses state-based navigation; call before replacing the active view.
export function confirmNavigation(): boolean {
  return [...blockers].every((allow) => allow());
}

export function useAttendanceNavigationGuard(dirty: boolean, saving: boolean) {
  useUnsavedChangesGuard(dirty, saving, "Attendance");
}

export function useUnsavedChangesGuard(
  dirty: boolean,
  saving: boolean,
  subject: "Attendance" | "Gradebook",
) {
  const { t } = useLocale();
  useEffect(() => {
    if (!dirty && !saving) return;
    const allow = () => {
      if (saving) {
        window.alert(t(`${subject} is saving. Please wait before leaving.`));
        return false;
      }
      return window.confirm(
        t(`You have unsaved ${subject.toLowerCase()} changes. Discard changes and leave?`),
      );
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    blockers.add(allow);
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      blockers.delete(allow);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [dirty, saving, subject, t]);
}
