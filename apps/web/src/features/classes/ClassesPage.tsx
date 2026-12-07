import { useLocale } from "../../lib/i18n";
import { useEffect, useMemo, useState, type FormEvent } from "react";

import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  LayoutGrid,
  List,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Users,
  X,
  Archive,
  AlertTriangle,
  RotateCcw,
} from "lucide-react";

import { useAuth } from "../../auth/auth-context";

import ClassEnrollmentList from "../enrollments/ClassEnrollmentList";

import {
  archiveClass,
  createClass,
  getClasses,
  getTeacherOptions,
  updateClass,
  getArchivedClasses,
  restoreClass,
  getClassById,
  type ClassRecord,
  type ClassListResponse,
  type TeacherOption,
} from "../../classes/class-api";

import "../../styles/features/classes/Classes.css";

// ============================================================
// TYPES & CONSTANTS
// ============================================================

type ViewMode = "grid" | "list";
type ClassView = "active" | "archived";
type ModalMode = "create" | "edit" | null;

const COLORS = ["violet", "blue", "orange", "green", "pink"] as const;

const PAGE_SIZE = 20;

const INITIAL_PAGINATION: ClassListResponse["pagination"] = {
  page: 1,
  limit: PAGE_SIZE,
  total: 0,
  totalPages: 0,
};

// ============================================================
// HELPERS
// ============================================================

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(-2)
    .join("")
    .toUpperCase();
}

function classColor(id: string) {
  const hash = Array.from(id).reduce(
    (value, char) => value + char.charCodeAt(0),
    0,
  );

  return COLORS[hash % COLORS.length];
}

function getTeacherName(item: ClassRecord): string {
  return item.teacher.user.fullName;
}

function getGrade(name: string): string | null {
  return name.match(/\b(10|11|12)\b/)?.[0] ?? null;
}

function getErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

// ============================================================
// CLASSES PAGE
// ============================================================

export default function ClassesPage() {
  const { errorText, t } = useLocale();
  const { user, token } = useAuth();

  const isAdmin = user?.role === "ADMIN";
  const [classView, setClassView] = useState<ClassView>("active");

  const isArchivedView = isAdmin && classView === "archived";

  // ----------------------------------------------------------
  // CLASS LIST
  // ----------------------------------------------------------

  const [classes, setClasses] = useState<ClassRecord[]>([]);

  const [pagination, setPagination] =
    useState<ClassListResponse["pagination"]>(INITIAL_PAGINATION);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  // ----------------------------------------------------------
  // FILTERS & VIEW
  // ----------------------------------------------------------

  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [grade, setGrade] = useState("All grades");
  const [teacher, setTeacher] = useState("All teachers");

  const [page, setPage] = useState(1);
  const [view, setView] = useState<ViewMode>("list");

  const [selectedId, setSelectedId] = useState<string | null>(null);

  // ----------------------------------------------------------
  // CREATE / EDIT MODAL
  // ----------------------------------------------------------

  const [modalMode, setModalMode] = useState<ModalMode>(null);

  const [editingClass, setEditingClass] = useState<ClassRecord | null>(null);

  const [teacherOptions, setTeacherOptions] = useState<TeacherOption[]>([]);

  const [loadingTeachers, setLoadingTeachers] = useState(false);

  const [teacherError, setTeacherError] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState("");

  const modalOpen = modalMode !== null;
  const isEditing = modalMode === "edit";

  // ==========================================================
  // ARCHIVE CLASS STATE
  // ==========================================================

  const [archivingClass, setArchivingClass] = useState<ClassRecord | null>(
    null,
  );

  const [archiving, setArchiving] = useState(false);

  const [archiveError, setArchiveError] = useState("");

  // ==========================================================
  // RESTORE CLASS STATE
  // ==========================================================

  const [restoreTarget, setRestoreTarget] = useState<ClassRecord | null>(null);

  const [isRestoring, setIsRestoring] = useState(false);

  const [restoreError, setRestoreError] = useState<string | null>(null);

  // ==========================================================
  // EFFECT 1: DEBOUNCED SEARCH
  // ==========================================================

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setSearch(query.trim());
      setPage(1);
      setSelectedId(null);
    }, 350);

    return () => window.clearTimeout(timeout);
  }, [query]);

  // ==========================================================
  // EFFECT 2: LOAD CLASSES
  // ==========================================================

  useEffect(() => {
    if (!token) {
      return;
    }

    let cancelled = false;

    async function loadClasses() {
      setLoading(true);
      setError("");

      try {
        const params = {
          page,
          limit: PAGE_SIZE,
          search,
        };

        const response = isArchivedView
          ? await getArchivedClasses(token!, params)
          : await getClasses(token!, params);

        if (cancelled) return;

        setClasses(response.items);
        setPagination(response.pagination);
      } catch (caught) {
        if (cancelled) return;

        setClasses([]);
        setError(getErrorMessage(caught, "Unable to load classes."));
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void loadClasses();

    return () => {
      cancelled = true;
    };
  }, [token, page, search, refreshKey, isArchivedView]);

  // ==========================================================
  // EFFECT 3: LOAD TEACHER OPTIONS FOR CREATE / EDIT
  // ==========================================================

  useEffect(() => {
    if (!modalOpen || !token || !isAdmin) {
      return;
    }

    let cancelled = false;

    async function loadTeachers() {
      setLoadingTeachers(true);
      setTeacherError("");
      setTeacherOptions([]);

      try {
        const result = await getTeacherOptions(token!);

        if (cancelled) return;

        setTeacherOptions(result);
      } catch (caught) {
        if (cancelled) return;

        setTeacherError(getErrorMessage(caught, "Unable to load teachers."));
      } finally {
        if (!cancelled) {
          setLoadingTeachers(false);
        }
      }
    }

    void loadTeachers();

    return () => {
      cancelled = true;
    };
  }, [modalOpen, token, isAdmin]);

  // ==========================================================
  // DERIVED DATA
  // ==========================================================

  const teachers = useMemo(() => {
    return [...new Set(classes.map(getTeacherName))].sort((a, b) =>
      a.localeCompare(b),
    );
  }, [classes]);

  const filteredClasses = useMemo(() => {
    return classes.filter((item) => {
      const matchGrade =
        grade === "All grades" || getGrade(item.name) === grade;

      const matchTeacher =
        teacher === "All teachers" || getTeacherName(item) === teacher;

      return matchGrade && matchTeacher;
    });
  }, [classes, grade, teacher]);

  // ============================================================
  // SELECTED CLASS FOR ENROLLMENT PANEL
  // ============================================================

  const selectedClass =
    filteredClasses.find((item) => item.id === selectedId) ?? null;
  // ==========================================================
  // HANDLERS
  // ==========================================================

  function retryLoadClasses() {
    setRefreshKey((previous) => previous + 1);
  }

  function resetModalState() {
    setFormError("");
    setTeacherError("");
    setTeacherOptions([]);
  }

  function openCreateModal() {
    if (!isAdmin) return;

    resetModalState();
    setEditingClass(null);
    setModalMode("create");
  }

  function openEditModal(item: ClassRecord) {
    if (!isAdmin) return;

    resetModalState();
    setEditingClass(item);
    setModalMode("edit");
  }

  function closeModal() {
    if (submitting) return;

    setModalMode(null);
    setEditingClass(null);
    resetModalState();
  }

  function refreshClassesAfterSave() {
    setQuery("");
    setSearch("");
    setGrade("All grades");
    setTeacher("All teachers");
    setSelectedId(null);
    setPage(1);

    setRefreshKey((previous) => previous + 1);
  }

  function switchClassView(nextView: ClassView) {
    if (nextView === "archived" && !isAdmin) {
      return;
    }

    setClassView(nextView);

    // Reset filters to avoid confusing empty results.
    setPage(1);
    setQuery("");
    setSearch("");
    setGrade("All grades");
    setTeacher("All teachers");
    setSelectedId(null);
  }

  function openRestoreModal(item: ClassRecord) {
    if (!isAdmin || !isArchivedView) return;

    setRestoreTarget(item);
    setRestoreError(null);
  }

  function closeRestoreModal() {
    if (isRestoring) return;

    setRestoreTarget(null);
    setRestoreError(null);
  }

  async function handleSubmitClass(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!token || !isAdmin || submitting) {
      return;
    }

    const formData = new FormData(event.currentTarget);

    const name = String(formData.get("name") ?? "").trim();

    const subject = String(formData.get("subject") ?? "").trim();

    const teacherId = String(formData.get("teacherId") ?? "").trim();

    const room = String(formData.get("room") ?? "").trim();

    const description = String(formData.get("description") ?? "").trim();

    if (!name) {
      setFormError("Class name is required.");
      return;
    }

    if (!teacherId) {
      setFormError("Please select a teacher.");
      return;
    }

    const validTeacher = teacherOptions.some(
      (option) => option.id === teacherId,
    );

    if (!validTeacher) {
      setFormError("Invalid teacher selection.");
      return;
    }

    setSubmitting(true);
    setFormError("");

    try {
      const payload = {
        name,
        teacherId,
        subject: subject || null,
        room: room || null,
        description: description || null,
      };

      if (isEditing) {
        if (!editingClass) {
          throw new Error("No class selected for editing.");
        }

        await updateClass(token, editingClass.id, payload);
      } else {
        await createClass(token, payload);
      }

      setModalMode(null);
      setEditingClass(null);

      refreshClassesAfterSave();
    } catch (caught) {
      setFormError(
        getErrorMessage(
          caught,
          isEditing ? "Unable to update class." : "Unable to create class.",
        ),
      );
    } finally {
      setSubmitting(false);
    }
  }

  function openArchiveModal(item: ClassRecord) {
    if (!isAdmin || archiving) return;

    setArchiveError("");
    setArchivingClass(item);
  }

  function closeArchiveModal() {
    if (archiving) return;

    setArchivingClass(null);
    setArchiveError("");
  }

  async function handleArchiveClass() {
    if (!token || !isAdmin || !archivingClass || archiving) {
      return;
    }

    const classId = archivingClass.id;

    setArchiving(true);
    setArchiveError("");

    try {
      await archiveClass(token, classId);

      // Close confirmation dialog.
      setArchivingClass(null);

      // Reset filters and return to the first page.
      setQuery("");
      setSearch("");
      setGrade("All grades");
      setTeacher("All teachers");
      setSelectedId(null);
      setPage(1);

      // Reload active classes from the backend.
      setRefreshKey((previous) => previous + 1);
    } catch (caught) {
      setArchiveError(getErrorMessage(caught, "Unable to archive this class."));
    } finally {
      setArchiving(false);
    }
  }

  async function handleRestoreClass() {
    if (
      !token ||
      !isAdmin ||
      !isArchivedView ||
      !restoreTarget ||
      isRestoring
    ) {
      return;
    }

    setIsRestoring(true);
    setRestoreError(null);

    try {
      await restoreClass(token, restoreTarget.id);

      // Close confirmation modal.
      setRestoreTarget(null);

      // Reload the list from the database.
      setPage(1);
      setRefreshKey((previous) => previous + 1);
    } catch (error) {
      setRestoreError(
        error instanceof Error ? error.message : "Failed to restore class.",
      );
    } finally {
      setIsRestoring(false);
    }
  }

  function toggleDetails(classId: string) {
    setSelectedId((current) => (current === classId ? null : classId));
  }

  // ============================================================
  // REFRESH CLASS AFTER ENROLLMENT CHANGES
  // ============================================================

  async function refreshClassEnrollmentCount(classId: string): Promise<void> {
    if (!token) {
      return;
    }

    try {
      const updatedClass = await getClassById(token, classId);

      setClasses((currentClasses) =>
        currentClasses.map((item) =>
          item.id === classId ? updatedClass : item,
        ),
      );
    } catch (error) {
      console.error("Failed to refresh class enrollment count:", error);

      // Fallback: reload the entire class list.
      setRefreshKey((previous) => previous + 1);
    }
  }

  function goToPreviousPage() {
    setPage((current) => Math.max(1, current - 1));
    setSelectedId(null);
  }

  function goToNextPage() {
    setPage((current) => Math.min(pagination.totalPages, current + 1));
    setSelectedId(null);
  }

  function renderClassActions(item: ClassRecord, expanded: boolean) {
    return (
      <div className="classes-card-actions">
        {/* Active: Edit and Archive */}
        {isAdmin && !isArchivedView && (
          <div className="classes-admin-actions">
            <button
              type="button"
              className="classes-edit-button"
              aria-label={t("Edit {name}", { name: item.name })}
              title={t("Edit class")}
              onClick={() => openEditModal(item)}
            >
              <Pencil size={16} />
            </button>

            <button
              type="button"
              className="classes-archive-button"
              aria-label={t("Archive {name}", { name: item.name })}
              title={t("Archive class")}
              onClick={() => openArchiveModal(item)}
            >
              <Archive size={16} />
            </button>
          </div>
        )}

        {/* Archived: Restore only */}
        {isAdmin && isArchivedView && (
          <div className="classes-admin-actions">
            <button
              type="button"
              className="classes-restore-button"
              onClick={() => openRestoreModal(item)}
              title={t("Restore {name}", { name: item.name })}
              aria-label={t("Restore {name}", { name: item.name })}
            >
              <RotateCcw size={16} />
              <span>{t("Restore")}</span>
            </button>
          </div>
        )}
        <button
          type="button"
          className="classes-details-button"
          aria-expanded={expanded}
          onClick={() => toggleDetails(item.id)}
        >
          <span>
            {expanded ? t("Hide class details") : t("View class details")}
          </span>
          <ArrowRight size={16} />
        </button>

      </div>
    );
  }

  // ==========================================================
  // RENDER
  // ==========================================================

  return (
    <div className="classes-ui">
      {/* TOOLBAR */}

      <section className="workspace-panel classes-directory">
        {/* FILTERS */}

        <div className="classes-filters">
          <label className="classes-search">
            <Search size={17} />

            <input
              aria-label={t("Search classes")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("Search classes by name...")}
            />
          </label>

          <select
            aria-label={t("Filter by grade")}
            value={grade}
            onChange={(event) => setGrade(event.target.value)}
          >
            <option value={"All grades"}>{t("All grades")}</option>
            <option value="10">{t("Grade 10")}</option>
            <option value="11">{t("Grade 11")}</option>
            <option value="12">{t("Grade 12")}</option>
          </select>

          <select
            aria-label={t("Filter by teacher")}
            value={teacher}
            onChange={(event) => setTeacher(event.target.value)}
          >
            <option value={"All teachers"}>{t("All teachers")}</option>

            {teachers.map((teacherName) => (
              <option key={teacherName} value={teacherName}>
                {teacherName}
              </option>
            ))}
          </select>

          <div className="classes-view-switch" aria-label={t("Layout mode")}>
            <button
              type="button"
              aria-label={t("Grid view")}
              aria-pressed={view === "grid"}
              className={view === "grid" ? "selected" : ""}
              onClick={() => setView("grid")}
            >
              <LayoutGrid size={18} />
            </button>

            <button
              type="button"
              aria-label={t("List view")}
              aria-pressed={view === "list"}
              className={view === "list" ? "selected" : ""}
              onClick={() => setView("list")}
            >
              <List size={18} />
            </button>
          </div>
          {isAdmin && !isArchivedView && (
            <button
              type="button"
              className="classes-primary"
              onClick={openCreateModal}
            >
              <Plus size={17} />
              {t("New Class")}
            </button>
          )}
        </div>
        {/* ACTIVE / ARCHIVED TABS */}
        {isAdmin && (
          <div
            className="classes-status-tabs"
            role="group"
            aria-label={t("Class status")}
          >
            <button
              type="button"
              className={!isArchivedView ? "active" : ""}
              aria-pressed={!isArchivedView}
              onClick={() => switchClassView("active")}
            >
              <BookOpen size={16} />
              {t("Active Classes")}
            </button>

            <button
              type="button"
              className={isArchivedView ? "active" : ""}
              aria-pressed={isArchivedView}
              onClick={() => switchClassView("archived")}
            >
              <Archive size={16} />
              {t("Archived Classes")}
            </button>
          </div>
        )}


        {/* LOADING */}

        {loading && (
          <div className="classes-empty" role="status">
            <RefreshCw size={28} />
            <h3>{t("Loading classes...")}</h3>
            <p>{t("Fetching your classes from the server.")}</p>
          </div>
        )}

        {/* ERROR */}

        {!loading && error && (
          <div className="classes-empty" role="alert">
            <h3>{t("Unable to load classes")}</h3>
            <p>{errorText(error)}</p>

            <button
              type="button"
              className="classes-primary"
              onClick={retryLoadClasses}
            >
              <RefreshCw size={16} />
              {t("Try again")}
            </button>
          </div>
        )}

        {/* CLASS CARDS */}

        {!loading && !error && (
          <>
            {view === "list" ? (
              <div className="workspace-table-scroll">
                <table className="workspace-table classes-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("Class")}</th>
                      <th scope="col" className="classes-table-teacher">{t("Teacher")}</th>
                      <th scope="col">{t("Status")}</th>
                      <th scope="col">{t("Actions")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredClasses.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <strong>{item.name}</strong>
                          <small>{item.subject || t("Subject not assigned")}</small>
                          <small className="classes-list-count">
                            {item._count.enrollments} {t("students")}
                          </small>
                          {selectedId === item.id && (
                            <>
                              <small>{item.room || t("Room not assigned")}</small>
                              {item.description && <small>{item.description}</small>}
                              {isArchivedView && item.archivedAt && (
                                <small>{t("Archived")} {new Date(item.archivedAt).toLocaleDateString()}</small>
                              )}
                            </>
                          )}
                        </td>
                        <td className="classes-table-teacher">{getTeacherName(item)}</td>
                        <td>
                          <span className="workspace-status" data-active={!isArchivedView}>
                            {t(isArchivedView ? "Archived" : "Open for classes")}
                          </span>
                        </td>
                        <td>{renderClassActions(item, selectedId === item.id)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="classes-grid">
                {filteredClasses.map((item) => {
                  const color = classColor(item.id);
                  const teacherName = getTeacherName(item);
                  const expanded = selectedId === item.id;

                  return (
                    <article className="classes-card" key={item.id}>
                      <div className="classes-card-top">
                        <span className={`classes-icon classes-${color}`}>
                          <BookOpen size={22} strokeWidth={1.7} />
                        </span>

                        <span
                          className={
                            isArchivedView
                              ? "classes-status is-archived"
                              : "classes-status"
                          }
                        >
                          <span />
                          {isArchivedView ? t("Archived") : t("Active")}
                        </span>
                      </div>

                      <h3>{item.name}</h3>

                      <p className="classes-subject">
                        {item.subject || t("Subject not assigned")}
                      </p>

                      <div className="classes-teacher">
                        <span className={`classes-avatar classes-${color}`}>
                          {initials(teacherName)}
                        </span>

                        <span>
                          <strong>{teacherName}</strong>
                          <small>{t("Class teacher")}</small>
                        </span>
                      </div>

                      <div className="classes-metadata">
                        <span>
                          <Users size={15} />
                          {item._count.enrollments}{" "}{t("students")}
                        </span>

                        <span>
                          <MapPin size={15} />
                          {item.room || t("Room not assigned")}
                        </span>
                      </div>

                      {/* Expanded details */}

                      {expanded && (
                        <div className="classes-detail">
                          {isArchivedView && item.archivedAt && (
                            <span>
                              <Archive size={15} />
                              {t("Archived")}{" "}
                              {new Date(item.archivedAt).toLocaleDateString()}
                            </span>
                          )}

                          <span>
                            <CalendarDays size={15} />
                            {t("Created")}{" "}{new Date(item.createdAt).toLocaleDateString()}
                          </span>

                          {item.description && <span>{item.description}</span>}
                        </div>
                      )}

                      {/* Class actions */}
                      {renderClassActions(item, expanded)}
                    </article>
                  );
                })}
              </div>
              )}

              {/* =====================================================
        M17.4.2 - CLASS ENROLLMENT PANEL
    ===================================================== */}

              {!isArchivedView && selectedClass && token && (
                <section
                  className="classes-enrollment-section"
                  aria-label={t("Enrollments for {name}", { name: selectedClass.name })}
                >
                  <div className="classes-enrollment-section-header">
                    <div>
                      <span className="classes-enrollment-eyebrow">
                        {t("CLASS ENROLLMENTS")}
                      </span>

                      <h3>{selectedClass.name}</h3>

                      <p>{t("View students enrolled in this class.")}</p>
                    </div>

                    <button
                      type="button"
                      className="classes-enrollment-close"
                      onClick={() => setSelectedId(null)}
                      aria-label={t("Close enrollment panel")}
                    >
                      <X size={16} />
                      {t("Close")}
                    </button>
                  </div>

                  <ClassEnrollmentList
                    key={selectedClass.id}
                    classId={selectedClass.id}
                    token={token}
                    onEnrollmentChanged={() => {
                      void refreshClassEnrollmentCount(selectedClass.id);
                    }}
                  />
                </section>
            )}

            {/* EMPTY STATE */}

            {filteredClasses.length === 0 && (
              <div className="classes-empty">
                <Search size={28} />
                <h3>{t("No classes found")}</h3>

                <p>
                  {classes.length === 0
                    ? isArchivedView
                      ? t("There are no archived classes matching your search.")
                      : t("There are no active classes matching your search.")
                    : t("Try another grade or teacher filter.")}
                </p>
              </div>
            )}

            {/* PAGINATION */}

            {pagination.totalPages > 1 && (
              <div
                className="classes-modal-actions"
                style={{
                  justifyContent: "center",
                  marginTop: 24,
                }}
              >
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={goToPreviousPage}
                >
                  {t("Previous")}
                </button>

                <span>
                  {t("Page")}{" "}{pagination.page}{" "}{t("of")}{" "}{pagination.totalPages}
                </span>

                <button
                  type="button"
                  disabled={page >= pagination.totalPages}
                  onClick={goToNextPage}
                >
                  {t("Next")}
                </button>
              </div>
            )}
          </>
        )}

      </section>

      {/* =====================================================
          SHARED CREATE / EDIT MODAL
      ===================================================== */}

      {modalOpen && isAdmin && (
        <div
          className="classes-modal-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeModal();
            }
          }}
        >
          <section
            className="classes-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="class-form-heading"
          >
            <div className="classes-modal-header">
              <div>
                <h2 id="class-form-heading">
                  {isEditing ? t("Edit class") : t("Create new class")}
                </h2>

                <p>
                  {isEditing
                    ? t("Update class information.")
                    : t("Add a new class to ClassFlow.")}
                </p>
              </div>

              <button
                type="button"
                aria-label={t("Close")}
                disabled={submitting}
                onClick={closeModal}
              >
                <X size={20} />
              </button>
            </div>

            <form
              key={isEditing ? editingClass?.id : "new-class"}
              onSubmit={handleSubmitClass}
            >
              <label>
                {t("Class name")}
                <input
                  name="name"
                  required
                  maxLength={120}
                  defaultValue={editingClass?.name ?? ""}
                  placeholder={t("e.g. Mathematics 10A3")}
                />
              </label>

              <label>
                {t("Subject")}
                <input
                  name="subject"
                  maxLength={120}
                  defaultValue={editingClass?.subject ?? ""}
                  placeholder={t("e.g. Mathematics")}
                />
              </label>

              <label>
                {t("Teacher")}
                <select
                  name="teacherId"
                  required
                  defaultValue={editingClass?.teacherId ?? ""}
                  disabled={loadingTeachers || teacherOptions.length === 0}
                >
                  <option value="">
                    {loadingTeachers
                      ? t("Loading teachers...")
                      : t("Select a teacher")}
                  </option>

                  {teacherOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.fullName}
                      {option.employeeCode ? ` (${option.employeeCode})` : ""}
                    </option>
                  ))}
                </select>
              </label>

              {teacherError && <p role="alert">{errorText(teacherError)}</p>}

              {!loadingTeachers &&
                !teacherError &&
                teacherOptions.length === 0 && (
                  <p>{t("No teacher profiles available.")}</p>
                )}

              <label>
                {t("Room")}
                <input
                  name="room"
                  maxLength={100}
                  defaultValue={editingClass?.room ?? ""}
                  placeholder={t("e.g. Room 201")}
                />
              </label>

              <label>
                {t("Description")}
                <textarea
                  name="description"
                  maxLength={2000}
                  rows={3}
                  defaultValue={editingClass?.description ?? ""}
                  placeholder={t("Class description...")}
                />
              </label>

              {formError && <p role="alert">{errorText(formError)}</p>}

              <div className="classes-modal-actions">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={closeModal}
                >
                  {t("Cancel")}
                </button>

                <button
                  type="submit"
                  className="classes-primary"
                  disabled={
                    submitting || loadingTeachers || teacherOptions.length === 0
                  }
                >
                  {isEditing ? <Pencil size={16} /> : <Plus size={16} />}

                  {submitting
                    ? isEditing
                      ? t("Saving...")
                      : t("Creating...")
                    : isEditing
                      ? t("Save changes")
                      : t("Create class")}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* =====================================================
          ARCHIVE CLASS CONFIRMATION MODAL
          ===================================================== */}

      {archivingClass && isAdmin && (
        <div
          className="classes-modal-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeArchiveModal();
            }
          }}
        >
          <section
            className="classes-archive-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="archive-class-heading"
            aria-describedby="archive-class-description"
          >
            <div className="classes-archive-icon">
              <AlertTriangle size={24} />
            </div>

            <h2 id="archive-class-heading">{t("Archive this class?")}</h2>

            <p id="archive-class-description">
              {t("Are you sure you want to archive")}{" "}
              <strong>{archivingClass.name}</strong>?
            </p>

            <p className="classes-archive-note">
              {t("This class will no longer appear in the active classes list. Its existing records will remain in the database.")}
            </p>

            {archiveError && (
              <p className="classes-archive-error" role="alert">
                {errorText(archiveError)}
              </p>
            )}

            <div className="classes-archive-actions">
              <button
                type="button"
                className="classes-archive-cancel"
                disabled={archiving}
                onClick={closeArchiveModal}
              >
                {t("Cancel")}
              </button>

              <button
                type="button"
                className="classes-archive-confirm"
                disabled={archiving}
                onClick={() => void handleArchiveClass()}
              >
                <Archive size={16} />

                {archiving ? t("Archiving...") : t("Archive class")}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* RESTORE CLASS CONFIRMATION */}
      {restoreTarget && (
        <div
          className="classes-modal-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeRestoreModal();
            }
          }}
        >
          <div
            className="classes-restore-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="restore-class-title"
          >
            <div className="classes-restore-icon">
              <RotateCcw size={22} />
            </div>

            <h2 id="restore-class-title">{t("Restore Class?")}</h2>

            <p>
              {t("Are you sure you want to restore")}{" "}
              <strong>{restoreTarget.name}</strong>?
            </p>

            <div className="classes-restore-note">
              {t("This class will return to the Active Classes list. Its existing information will be preserved.")}
            </div>

            {restoreError && (
              <p className="classes-restore-error" role="alert">
                {errorText(restoreError)}
              </p>
            )}

            <div className="classes-restore-actions">
              <button
                type="button"
                className="classes-archive-cancel"
                onClick={closeRestoreModal}
                disabled={isRestoring}
              >
                {t("Cancel")}
              </button>

              <button
                type="button"
                className="classes-restore-confirm"
                onClick={handleRestoreClass}
                disabled={isRestoring}
              >
                <RotateCcw size={16} />
                {isRestoring ? t("Restoring...") : t("Restore Class")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
