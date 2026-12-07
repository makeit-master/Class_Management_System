import { useLocale } from "../../lib/i18n";
import { useCallback, useState } from "react";
import { getStudents } from "../students/student-api";
import {
  createInvoice,
  createReplacement,
  finalizeInvoice,
  getInvoice,
  invoiceMonth,
  listDiscounts,
  recalculateInvoice,
  voidInvoice,
  type Discount,
  type Invoice,
} from "./tuition.api";
import { LoadState, Pagination } from "./tuition-controls";
import {
  currentMonth,
  formatDate,
  formatVnd,
  useTuitionAction,
  useTuitionQuery,
} from "./tuition-state";

const statusLabel = {
  DRAFT: "Draft",
  FINALIZED: "Finalized",
  VOIDED: "Voided",
};

function DiscountSelect({
  options,
  value,
  onChange,
}: {
  options: Discount[];
  value: string;
  onChange: (id: string) => void;
}) {
  const { t } = useLocale();
  return (
    <label>
      {t("Discount code")}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{t("No discount")}</option>
        {options
          .filter((code) => code.isActive || code.id === value)
          .map((code) => (
            <option key={code.id} value={code.id}>
              {code.code} · {code.name}
              {code.isActive ? "" : t("(inactive)")}
            </option>
          ))}
        {value && !options.some((code) => code.id === value) && (
          <option value={value}>{t("Previously selected code")}</option>
        )}
      </select>
    </label>
  );
}

function DraftForm({
  token,
  month,
  discounts,
  onCreate,
}: {
  token: string;
  month: string;
  discounts: Discount[];
  onCreate: (studentId: string, discountId: string | null) => void;
}) {
  const { t } = useLocale();
  const [search, setSearch] = useState("");
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [studentId, setStudentId] = useState("");
  const [code, setCode] = useState("");
  const students = useTuitionQuery(
    useCallback(
      () =>
        getStudents(token, {
          page,
          search,
          status: archived ? "archived" : "active",
        }),
      [token, page, search, archived],
    ),
  );
  return (
    <details className="tuition-card">
      <summary>{t("Create a draft")}</summary>
      <form
        className="tuition-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (studentId && month) onCreate(studentId, code || null);
        }}
      >
        <div className="tuition-fields">
          <label>
            {t("Find a student")}
            <input
              value={search}
              maxLength={100}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
                setStudentId("");
              }}
              placeholder={t("Name or student code")}
            />
          </label>
          <label>
            {t("Student records")}
            <select
              value={archived ? "archived" : "active"}
              onChange={(event) => {
                setArchived(event.target.value === "archived");
                setPage(1);
                setStudentId("");
              }}
            >
              <option value="active">{t("Active")}</option>
              <option value="archived">{t("Archived")}</option>
            </select>
          </label>
          <label>
            {t("Student")}
            <select
              required
              value={studentId}
              onChange={(event) => setStudentId(event.target.value)}
              disabled={students.loading}
            >
              <option value="">{t("Select a student")}</option>
              {students.data?.items.map((student) => (
                <option key={student.id} value={student.id}>
                  {student.fullName} · {student.studentCode}
                </option>
              ))}
            </select>
          </label>
          <DiscountSelect options={discounts} value={code} onChange={setCode} />
        </div>
        <LoadState
          error={students.error}
          loading={students.loading}
          retry={students.reload}
        />
        <Pagination
          page={page}
          totalPages={students.data?.pagination.totalPages ?? page}
          onPage={(next) => {
            setPage(next);
            setStudentId("");
          }}
        />
        <button className="tuition-primary" disabled={!studentId || !month}>
          {t("Create draft for")} {month || t("selected month")}
        </button>
      </form>
    </details>
  );
}

function InvoiceDetail({
  invoice,
  discounts,
  onOpen,
  onWrite,
}: {
  invoice: Invoice;
  discounts: Discount[];
  onOpen: (id: string) => void;
  onWrite: (
    action: "recalculate" | "finalize" | "void" | "replace",
    value?: string | null,
  ) => void;
}) {
  const { t } = useLocale();
  const [code, setCode] = useState(invoice.selectedDiscountId ?? "");
  const [reviewed, setReviewed] = useState(false);
  const [reason, setReason] = useState("");
  const hasCalculation = invoice.draftSourceHash !== null;
  const stage = invoice.status;
  return (
    <section
      className="tuition-card tuition-detail"
      aria-label={t("Invoice details")}
    >
      <div className="tuition-bar">
        <div>
          <h3>{invoice.studentNameSnapshot}</h3>
          <p>
            {invoice.studentCodeSnapshot} · {invoice.billingMonth}
          </p>
        </div>
        <span className="tuition-status" data-status={stage}>
          {t(statusLabel[stage])}
        </span>
      </div>
      <p className="tuition-reference">
        {t("Invoice")} {invoice.invoiceNumber}
      </p>
      {invoice.replacesInvoiceId && (
        <button
          type="button"
          onClick={() => onOpen(invoice.replacesInvoiceId!)}
        >
          {t("View previous invoice")}
        </button>
      )}
      {invoice.replacedById && (
        <button type="button" onClick={() => onOpen(invoice.replacedById!)}>
          {t("View replacement")}
        </button>
      )}
      <dl className="tuition-totals">
        <div>
          <dt>{t("Subtotal")}</dt>
          <dd>{formatVnd(invoice.subtotalVnd)}</dd>
        </div>
        <div>
          <dt>{t("Discount")}</dt>
          <dd>{formatVnd(invoice.discountAmountVnd)}</dd>
        </div>
        <div>
          <dt>{t("Total")}</dt>
          <dd>{formatVnd(invoice.totalVnd)}</dd>
        </div>
      </dl>
      {invoice.redemption && (
        <p>
          {t("Discount")} {invoice.redemption.codeSnapshot} ·{" "}
          {invoice.redemption.status === "REVERSED"
            ? t("Usage returned")
            : t("Applied")}
        </p>
      )}
      {invoice.finalizedAt && (
        <p>
          {t("Finalized")} {formatDate(invoice.finalizedAt)}
        </p>
      )}
      {invoice.voidedAt && (
        <p>
          {t("Voided")} {formatDate(invoice.voidedAt)} · {invoice.voidReason}
        </p>
      )}
      {stage === "DRAFT" && !!invoice.missingRates?.length && (
        <p className="tuition-warning">
          {invoice.missingRates.length}{" "}
          {t("class(es) need a tuition rate before finalizing.")}
        </p>
      )}
      {stage === "DRAFT" && !!invoice.missingAttendance?.length && (
        <p className="tuition-warning">
          {invoice.missingAttendance.length}{" "}
          {t("completed session(s) have unmarked attendance.")}
        </p>
      )}
      <h4>{t("Classes and sessions")}</h4>
      {!invoice.items.length && (
        <p>{t("No attended sessions in this invoice.")}</p>
      )}
      {invoice.items.map((item) => (
        <details className="tuition-line" key={item.id}>
          <summary>
            <strong>{item.classNameSnapshot}</strong>
            <span>
              {item.billableSessions} {t("billable ·")} {item.freeTrialSessions}{" "}
              {t("free trial ·")} {formatVnd(item.amountVnd)}
            </span>
          </summary>
          <p>
            {t("Rate per session:")}{" "}
            {item.ratePerSessionVnd === null
              ? t("Not configured")
              : formatVnd(item.ratePerSessionVnd)}
          </p>
          <ul>
            {item.sessions.map((session) => (
              <li key={session.id}>
                <span>
                  {formatDate(session.sessionStartsAtSnapshot)} ·{" "}
                  {session.billingType === "FREE_TRIAL"
                    ? t("Free trial")
                    : t("Billable")}
                </span>
                <strong>{formatVnd(session.amountVnd)}</strong>
              </li>
            ))}
          </ul>
        </details>
      ))}
      {stage === "DRAFT" && (
        <div className="tuition-form">
          <DiscountSelect
            options={discounts}
            value={code}
            onChange={(value) => {
              setCode(value);
              setReviewed(false);
            }}
          />
          <div className="tuition-actions">
            <button
              type="button"
              onClick={() => onWrite("recalculate", code || null)}
            >
              {t("Recalculate draft")}
            </button>
            <button
              type="button"
              className="tuition-primary"
              disabled={
                !reviewed ||
                !hasCalculation ||
                !!invoice.missingRates?.length ||
                code !== (invoice.selectedDiscountId ?? "")
              }
              onClick={() => {
                setReviewed(false);
                onWrite("finalize");
              }}
            >
              {t("Finalize invoice")}
            </button>
          </div>
          {!hasCalculation ? (
            <p>
              {t(
                "Recalculate to review current rates and attendance before finalizing.",
              )}
            </p>
          ) : (
            <label className="tuition-check">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(event) => setReviewed(event.target.checked)}
                disabled={code !== (invoice.selectedDiscountId ?? "")}
              />{" "}
              {t("I reviewed this draft and its charges.")}
            </label>
          )}
          {hasCalculation && invoice.missingAttendance === undefined && (
            <p>{t("Recalculate to refresh attendance warnings.")}</p>
          )}
        </div>
      )}
      {stage === "FINALIZED" && (
        <details className="tuition-line">
          <summary>{t("Void invoice")}</summary>
          <form
            className="tuition-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (reason.trim()) onWrite("void", reason.trim());
            }}
          >
            <label>
              {t("Void reason")}
              <textarea
                required
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
            <p>
              {t(
                "Voiding preserves this invoice and returns any discount usage.",
              )}
            </p>
            <button className="tuition-danger" disabled={!reason.trim()}>
              {t("Confirm void")}
            </button>
          </form>
        </details>
      )}
      {stage === "VOIDED" && !invoice.replacedById && (
        <div className="tuition-form">
          <DiscountSelect options={discounts} value={code} onChange={setCode} />
          <button
            type="button"
            onClick={() => onWrite("replace", code || null)}
          >
            {t("Create replacement draft")}
          </button>
        </div>
      )}
    </section>
  );
}

export default function InvoicesPanel({ token }: { token: string }) {
  const { errorText, t } = useLocale();
  const [month, setMonth] = useState(currentMonth);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<{
    id: string;
    snapshot?: Invoice;
  }>();
  const list = useTuitionQuery(
    useCallback(
      () =>
        month
          ? invoiceMonth(token, month, page)
          : Promise.resolve({ items: [], totalPages: 0 }),
      [token, month, page],
    ),
  );
  const discounts = useTuitionQuery(
    useCallback(() => listDiscounts(token), [token]),
  );
  const selectedId = selected?.id;
  const snapshot = selected?.snapshot;
  const detail = useTuitionQuery(
    useCallback(
      () =>
        selectedId && !snapshot
          ? getInvoice(token, selectedId)
          : Promise.resolve(snapshot),
      [token, selectedId, snapshot],
    ),
  );
  const invoice = snapshot ?? detail.data;
  const action = useTuitionAction();

  function save(result: Invoice) {
    setSelected({ id: result.id, snapshot: result });
    list.reload();
  }

  function write(
    kind: "recalculate" | "finalize" | "void" | "replace",
    value?: string | null,
  ) {
    if (!invoice) return;
    void action.run(async () => {
      switch (kind) {
        case "recalculate":
          save(await recalculateInvoice(token, invoice.id, value ?? null));
          break;
        case "finalize":
          save(await finalizeInvoice(token, invoice.id, invoice.draftRevision));
          break;
        case "void":
          save(await voidInvoice(token, invoice.id, value!));
          break;
        case "replace":
          save(await createReplacement(token, invoice.id, value ?? null));
          break;
      }
    });
  }

  return (
    <fieldset className="tuition-stack" disabled={action.busy}>
      {action.error && (
        <p className="tuition-error" role="alert">
          {errorText(action.error)}
        </p>
      )}
      {action.busy && <p role="status">{t("Saving invoice…")}</p>}
      <LoadState
        error={discounts.error}
        loading={discounts.loading}
        retry={discounts.reload}
      />
      <div className="tuition-invoice-controls">
        <section
          className="tuition-card tuition-billing-filter"
          aria-label={t("Invoice filters")}
        >
          <label>
            {t("Billing month")}
            <input
              type="month"
              value={month}
              onChange={(event) => {
                setMonth(event.target.value);
                setPage(1);
                setSelected(undefined);
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => {
              list.reload();
              discounts.reload();
            }}
          >
            {t("Refresh list")}
          </button>
        </section>
        <DraftForm
          token={token}
          month={month}
          discounts={discounts.data ?? []}
          onCreate={(studentId, discountId) =>
            void action.run(async () => {
              setPage(1);
              save(await createInvoice(token, studentId, month, discountId));
            })
          }
        />
      </div>
      <div className="tuition-invoice-results">
        <section
          className="tuition-card"
          aria-label={t("Invoices for the selected month")}
        >
          <h3>{t("Monthly invoices")}</h3>
          <LoadState
            error={list.error}
            loading={list.loading}
            retry={list.reload}
          />
          {list.data?.items.length === 0 && (
            <p>{t("No invoices for this month.")}</p>
          )}
          {!!list.data?.items.length && (
            <div className="workspace-table-scroll">
              <table className="workspace-table tuition-invoice-table">
                <thead>
                  <tr>
                    <th scope="col">{t("Student")}</th>
                    <th scope="col">{t("Total")}</th>
                    <th scope="col">{t("Status")}</th>
                    <th scope="col">{t("Actions")}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((row) => (
                    <tr key={row.id}>
                      <td><strong>{row.studentNameSnapshot}</strong><small>{row.studentCodeSnapshot}</small></td>
                      <td>{formatVnd(row.totalVnd)}</td>
                      <td>
                        <span className="workspace-status" data-active={row.status === "FINALIZED"}>
                          {t(statusLabel[row.status])}
                        </span>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="directory-row-action"
                          aria-label={t("View invoice for {name}", { name: row.studentNameSnapshot })}
                          aria-pressed={selectedId === row.id}
                          onClick={() => setSelected({ id: row.id })}
                        >
                          {t("View invoice")}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={page}
            totalPages={list.data?.totalPages ?? page}
            onPage={setPage}
          />
        </section>
        {selectedId && !snapshot && (
          <LoadState
            error={detail.error}
            loading={detail.loading}
            retry={detail.reload}
          />
        )}
        {invoice && (
          <InvoiceDetail
            key={`${invoice.id}:${invoice.draftRevision}:${invoice.status}`}
            invoice={invoice}
            discounts={discounts.data ?? []}
            onOpen={(id) => setSelected({ id })}
            onWrite={write}
          />
        )}
      </div>
    </fieldset>
  );
}
