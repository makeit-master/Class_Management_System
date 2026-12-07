import { useLocale } from "../../lib/i18n";
import { useEffect, useState, type FormEvent } from "react";
import { Plus, Search, Pencil, X } from "lucide-react";
import { useAuth } from "../../auth/auth-context";
import { apiClient } from "../../lib/api-client";
import "../../styles/features/teachers/Teachers.css";

type Teacher = {
  id: string;
  employeeCode: string | null;
  subject: string | null;
  phone: string | null;
  bio: string | null;
  user: { fullName: string; email: string; isActive: boolean };
  classes: { id: string; name: string; archivedAt: string | null }[];
};
type Directory = {
  items: Teacher[];
  pagination: { total: number; totalPages: number };
};
const blank = {
  fullName: "",
  email: "",
  employeeCode: "",
  subject: "",
  phone: "",
  bio: "",
  password: "",
};
export default function TeachersPage() {
  const { errorText, t: translate } = useLocale();
  const { token, user } = useAuth();
  const [data, setData] = useState<Directory | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<Teacher | null>(null);
  const [editing, setEditing] = useState<Teacher | null>(null);
  const [form, setForm] = useState(false);
  const [draft, setDraft] = useState(blank);
  const [target, setTarget] = useState<Teacher | null>(null);
  useEffect(() => {
    if (user?.role !== "ADMIN") return;
    let ignore = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      apiClient<Directory>(
        `/teachers?page=${page}&limit=12&search=${encodeURIComponent(query)}`,
        { token },
      )
        .then((d) => {
          if (!ignore) {
            if (!d.items.length && page > 1) setPage(page - 1);
            else setData(d);
          }
        })
        .catch((e) => {
          if (!ignore) setError(e.message);
        })
        .finally(() => {
          if (!ignore) setLoading(false);
        });
    }, 200);
    return () => {
      ignore = true;
      clearTimeout(timer);
    };
  }, [token, user?.role, page, query, refresh]);
  if (user?.role !== "ADMIN")
    return (
      <div className="teachers-empty">
        {translate("Teacher management is available to administrators only.")}
      </div>
    );
  function begin(t: Teacher | null) {
    setEditing(t);
    setDraft(
      t
        ? {
            ...blank,
            fullName: t.user.fullName,
            email: t.user.email,
            employeeCode: t.employeeCode ?? "",
            subject: t.subject ?? "",
            phone: t.phone ?? "",
            bio: t.bio ?? "",
          }
        : blank,
    );
    setSelected(null);
    setFormError("");
    setForm(true);
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    if (!editing && Object.values(draft).some((value) => !value.trim())) {
      setFormError("Complete all fields before creating the record.");
      return;
    }
    setBusy(true);
    setFormError("");
    try {
      const { password, ...fields } = draft;
      await apiClient(`/teachers${editing ? `/${editing.id}` : ""}`, {
        token,
        method: editing ? "PATCH" : "POST",
        body: JSON.stringify(editing ? fields : { ...fields, password }),
      });
      setForm(false);
      setDraft(blank);
      setMessage(editing ? "Teacher updated." : "Teacher account created.");
      setRefresh((v) => v + 1);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Unable to save teacher.");
    } finally {
      setBusy(false);
    }
  }
  async function changeStatus() {
    if (!target) return;
    setBusy(true);
    setFormError("");
    try {
      await apiClient(
        `/teachers/${target.id}/${target.user.isActive ? "deactivate" : "reactivate"}`,
        { token, method: "PATCH" },
      );
      setMessage("Teacher status updated.");
      setTarget(null);
      setRefresh((v) => v + 1);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Unable to update status.");
    } finally {
      setBusy(false);
    }
  }
  async function profile(t: Teacher) {
    setError("");
    try {
      setSelected(await apiClient<Teacher>(`/teachers/${t.id}`, { token }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to load profile.");
    }
  }
  const button = "teachers-btn teachers-btn-secondary";
  return (
    <div className="teachers-page">
      <section className="workspace-panel teachers-directory-panel">
        <div className="workspace-toolbar teachers-toolbar">
          <label className="teachers-search">
            <Search size={17} />
            <input
              aria-label={translate("Search teachers")}
              placeholder={translate("Search teachers, subjects, emails...")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          </label>
          <span className="teachers-results">
            {data?.pagination.total ?? 0} {translate("teachers")}
          </span>
          <button
            className="teachers-btn teachers-btn-primary"
            onClick={() => begin(null)}
          >
            <Plus size={17} />
            {translate("Add Teacher")}
          </button>
        </div>
        {message && <p role="status">{translate(message)}</p>}
        {error && (
          <div role="alert">
            {errorText(error)}{" "}
            <button className={button} onClick={() => setRefresh((v) => v + 1)}>
              {translate("Retry")}
            </button>
          </div>
        )}
        {loading ? (
          <p role="status">{translate("Loading teachers...")}</p>
        ) : (
          !error && (
            <>
              {!!data?.items.length && (
                <div className="workspace-table-scroll teachers-directory" role="region" aria-label={translate("Teachers")} tabIndex={0}>
                  <table className="workspace-table">
                    <thead>
                      <tr>
                        <th scope="col">{translate("Teacher")}</th>
                        <th scope="col" className="teachers-directory-subject">{translate("Subject")}</th>
                        <th scope="col">{translate("Status")}</th>
                        <th scope="col">{translate("Actions")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((teacher) => (
                        <tr key={teacher.id}>
                          <td>
                            <div className="teachers-directory-person">
                              <span className="teachers-directory-avatar" aria-hidden="true">
                                {teacher.user.fullName.trim().split(/\s+/).slice(-2).map((part) => part[0]).join("").toUpperCase()}
                              </span>
                              <span>
                                <strong>{teacher.user.fullName}</strong>
                                <small>{teacher.employeeCode || translate("No employee code")}</small>
                              </span>
                            </div>
                          </td>
                          <td className="teachers-directory-subject">
                            {teacher.subject || translate("Subject not provided")}
                          </td>
                          <td>
                            <span className="workspace-status teachers-directory-status" data-active={teacher.user.isActive}>
                              {translate(teacher.user.isActive ? "Active" : "Inactive")}
                            </span>
                          </td>
                          <td>
                            <div className="teachers-directory-actions">
                              <button className={`${button} directory-row-action`} onClick={() => profile(teacher)}>
                                {translate("View profile")}
                              </button>
                              <button
                                className="teachers-icon-btn directory-row-action"
                                aria-label={translate("Edit {name}", { name: teacher.user.fullName })}
                                onClick={() => begin(teacher)}
                              >
                                <Pencil size={16} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {data?.items.length === 0 && (
                <div className="teachers-empty">
                  <h3>{translate("No teachers found")}</h3>
                  <p>{translate("Try another search or add a teacher.")}</p>
                </div>
              )}
              <div className="teachers-modal-actions">
                <button
                  className={button}
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  {translate("Previous")}
                </button>
                <span>
                  {translate("Page")} {page} {translate("of")}{" "}
                  {Math.max(1, data?.pagination.totalPages ?? 1)}
                </span>
                <button
                  className={button}
                  disabled={page >= (data?.pagination.totalPages ?? 1)}
                  onClick={() => setPage((p) => p + 1)}
                >
                  {translate("Next")}
                </button>
              </div>
            </>
          )
        )}
      </section>
      {(form || selected || target) && (
        <div className="teachers-overlay">
          <section
            className="teachers-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="teacher-dialog-title"
            onKeyDown={(e) => {
              if (e.key === "Escape" && !busy) {
                setForm(false);
                setSelected(null);
                setTarget(null);
                setDraft(blank);
              }
            }}
          >
            <div className="teachers-modal-head">
              <h2 id="teacher-dialog-title">
                {form
                  ? editing
                    ? translate("Edit teacher")
                    : translate("Add new teacher")
                  : selected
                    ? translate("Teacher profile")
                    : target?.user.isActive
                      ? translate("Deactivate teacher")
                      : translate("Reactivate teacher")}
              </h2>
              <button
                className="teachers-icon-btn"
                aria-label={translate("Close")}
                disabled={busy}
                onClick={() => {
                  setForm(false);
                  setSelected(null);
                  setTarget(null);
                  setDraft(blank);
                }}
              >
                <X size={19} />
              </button>
            </div>
            {form && (
              <form onSubmit={save}>
                <p className="teachers-dialog-hint">
                  {editing
                    ? translate("Update the teacher profile.")
                    : translate(
                        "Set an initial password (12–72 bytes). Share credentials with the teacher through a secure channel.",
                      )}
                </p>
                <div className="teachers-fields">
                  {(Object.keys(blank) as (keyof typeof blank)[])
                    .filter((k) => k !== "password" || !editing)
                    .map((k) => (
                      <label key={k}>
                        {translate({
                            fullName: "Full name",
                            email: "Email address",
                            employeeCode: "Employee code",
                            subject: "Subject",
                            phone: "Phone",
                            bio: "Biography",
                            password: "Initial password",
                        }[k])}
                        <input
                          autoFocus={k === "fullName"}
                          required={!editing || k === "fullName" || k === "email"}
                          type={
                            k === "password"
                              ? "password"
                              : k === "email"
                                ? "email"
                                : "text"
                          }
                          autoComplete={
                            k === "password" ? "new-password" : "off"
                          }
                          minLength={k === "password" ? 12 : undefined}
                          maxLength={
                            {
                              fullName: 120,
                              email: 254,
                              employeeCode: 50,
                              subject: 120,
                              phone: 30,
                              bio: 2000,
                              password: 72,
                            }[k]
                          }
                          value={draft[k]}
                          onChange={(e) =>
                            setDraft((d) => ({ ...d, [k]: e.target.value }))
                          }
                        />
                      </label>
                    ))}
                </div>
                {formError && <p role="alert">{errorText(formError)}</p>}
                <div className="teachers-modal-actions">
                  <button
                    className="teachers-btn teachers-btn-primary"
                    disabled={busy}
                  >
                    {busy ? translate("Saving...") : translate("Save teacher")}
                  </button>
                </div>
              </form>
            )}
            {selected && (
              <>
                <div className="teachers-profile">
                  <h3>{selected.user.fullName}</h3>
                  <p>{selected.subject}</p>
                </div>
                <dl className="teachers-profile-details">
                  {Object.entries({
                    Email: selected.user.email,
                    Phone: selected.phone,
                    "Employee code": selected.employeeCode,
                    Biography: selected.bio,
                    Status: selected.user.isActive ? "Active" : "Inactive",
                    Classes: selected.classes
                      .map(
                        (c) => `${c.name}${c.archivedAt ? " (archived)" : ""}`,
                      )
                      .join(", "),
                  }).map(([k, v]) => (
                    <div key={k}>
                      <dt>{translate(k)}</dt>
                      <dd>{k === "Status" && v ? translate(v) : v || translate("Not provided")}</dd>
                    </div>
                  ))}
                </dl>
                <div className="teachers-modal-actions">
                  <button
                    className={button}
                    onClick={() => {
                      setTarget(selected);
                      setSelected(null);
                      setFormError("");
                    }}
                  >
                    {selected.user.isActive
                      ? translate("Deactivate")
                      : translate("Reactivate")}
                  </button>
                  <button className={button} onClick={() => begin(selected)}>
                    {translate("Edit teacher")}
                  </button>
                </div>
              </>
            )}
            {target && (
              <>
                <p>
                  {target.user.isActive
                    ? translate(
                        "Reassign all active classes first. Historical records will be preserved and account access will be disabled.",
                      )
                    : translate(
                        "Restore access using the existing account and password.",
                      )}
                </p>
                <p>{target.user.fullName}</p>
                {formError && <p role="alert">{errorText(formError)}</p>}
                <div className="teachers-modal-actions">
                  <button
                    className="teachers-btn teachers-btn-primary"
                    disabled={busy}
                    onClick={changeStatus}
                  >
                    {busy ? translate("Saving...") : translate("Confirm")}
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
