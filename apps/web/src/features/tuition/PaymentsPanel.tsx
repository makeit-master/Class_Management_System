import { useLocale } from "../../lib/i18n";
import { useCallback, useRef, useState } from "react";
import { apiClient } from "../../lib/api-client";
import { LoadState, Pagination } from "./tuition-controls";
import {
  currentMonth,
  formatDate,
  formatVnd,
  useTuitionAction,
  useTuitionQuery,
} from "./tuition-state";

type InvoiceSummary = {
  id: string;
  invoiceNumber: string;
  studentNameSnapshot: string;
  studentCodeSnapshot: string;
  status: "FINALIZED" | "VOIDED";
  totalVnd: string;
};
type Payment = {
  id: string;
  amountVnd: string;
  recordedAt: string;
  reversedAt: string | null;
  reversalReason: string | null;
  recordedBy: { fullName: string };
  reversedBy: { fullName: string } | null;
};
type History = InvoiceSummary & {
  paidVnd: string;
  balanceVnd: string;
  payments: Payment[];
};
const root = "/tuition-payments";

function PaymentDetails({
  invoice,
  token,
  admin,
  onChange,
}: {
  invoice: History;
  token: string;
  admin: boolean;
  onChange: (history: History) => void;
}) {
  const { errorText, t } = useLocale();
  const [amount, setAmount] = useState("");
  const request = useRef<{ amount: string; id: string } | null>(null);
  const action = useTuitionAction();
  const [reversing, setReversing] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const validAmount =
    /^[1-9]\d{0,18}$/.test(amount) &&
    BigInt(amount) <= BigInt(invoice.balanceVnd);
  return (
    <fieldset className="tuition-card tuition-stack" disabled={action.busy}>
      <section aria-label={t("Payment history")} className="tuition-stack">
        <div>
          <h3>{invoice.studentNameSnapshot}</h3>
          <p>{invoice.invoiceNumber}</p>
        </div>
        <dl className="tuition-totals">
          <div>
            <dt>{t("Invoice total")}</dt>
            <dd>{formatVnd(invoice.totalVnd)}</dd>
          </div>
          <div>
            <dt>{t("Paid")}</dt>
            <dd>{formatVnd(invoice.paidVnd)}</dd>
          </div>
          <div>
            <dt>{t("Outstanding")}</dt>
            <dd>{formatVnd(invoice.balanceVnd)}</dd>
          </div>
        </dl>
        {action.error && (
          <p className="tuition-error" role="alert">
            {errorText(action.error)}
          </p>
        )}
        {action.busy && <p role="status">{t("Saving payment…")}</p>}
        {invoice.status === "VOIDED" ? (
          <p>{t("Voided invoice")}</p>
        ) : invoice.balanceVnd === "0" ? (
          <p>{t("Paid in full")}</p>
        ) : (
          <form
            className="tuition-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (!validAmount) return;
              const retry =
                request.current?.amount === amount
                  ? request.current
                  : { amount, id: crypto.randomUUID() };
              request.current = retry;
              void action.run(async () => {
                const result = await apiClient<History>(
                  `${root}/${invoice.id}`,
                  {
                    token,
                    method: "POST",
                    body: JSON.stringify({
                      requestId: retry.id,
                      amountVnd: amount,
                    }),
                  },
                );
                onChange(result);
                request.current = null;
                setAmount("");
              });
            }}
          >
            <label>
              {t("Amount received (VND)")}
              <input
                value={amount}
                onChange={(event) => setAmount(event.target.value.trim())}
                inputMode="numeric"
                maxLength={19}
                required
              />
            </label>
            {amount && !validAmount && (
              <p>{t("Enter a whole VND amount within the outstanding balance.")}</p>
            )}
            <button className="tuition-primary" disabled={!validAmount}>
              {t("Record payment")}
            </button>
          </form>
        )}
        {!invoice.payments.length && <p>{t("No payments recorded.")}</p>}
        {invoice.payments.map((payment) => (
          <article key={payment.id} className="tuition-line">
            <div className="tuition-bar">
              <strong>{formatVnd(payment.amountVnd)}</strong>
              <span>{payment.reversedAt ? t("Reversed") : t("Recorded")}</span>
            </div>
            <p>
              {formatDate(payment.recordedAt)} · {payment.recordedBy.fullName}
            </p>
            {payment.reversedAt && (
              <p>
                {formatDate(payment.reversedAt)} ·{" "}
                {payment.reversedBy?.fullName} · {payment.reversalReason}
              </p>
            )}
            {admin &&
              invoice.status === "FINALIZED" &&
              !payment.reversedAt &&
              (reversing === payment.id ? (
                <form
                  className="tuition-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (!reason.trim()) return;
                    void action.run(async () => {
                      onChange(
                        await apiClient<History>(
                          `${root}/${invoice.id}/${payment.id}/reverse`,
                          {
                            token,
                            method: "POST",
                            body: JSON.stringify({ reason: reason.trim() }),
                          },
                        ),
                      );
                      setReversing(null);
                    });
                  }}
                >
                  <label>
                    {t("Reversal reason")}
                    <textarea
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      maxLength={500}
                      required
                    />
                  </label>
                  <div className="tuition-actions">
                    <button
                      className="tuition-danger"
                      disabled={!reason.trim()}
                    >
                      {t("Confirm reversal")}
                    </button>
                    <button type="button" onClick={() => setReversing(null)}>
                      {t("Cancel")}
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setReason("");
                    setReversing(payment.id);
                  }}
                >
                  {t("Reverse payment")}
                </button>
              ))}
          </article>
        ))}
      </section>
    </fieldset>
  );
}

function SelectedPayments({
  token,
  admin,
  id,
}: {
  token: string;
  admin: boolean;
  id: string;
}) {
  const [latest, setLatest] = useState<History>();
  const query = useTuitionQuery(
    useCallback(
      () => apiClient<History>(`${root}/${id}`, { token }),
      [id, token],
    ),
  );
  const invoice = latest ?? query.data;
  return invoice ? (
    <PaymentDetails
      invoice={invoice}
      token={token}
      admin={admin}
      onChange={setLatest}
    />
  ) : (
    <LoadState
      error={query.error}
      loading={query.loading}
      retry={query.reload}
    />
  );
}

export default function PaymentsPanel({
  token,
  admin,
}: {
  token: string;
  admin: boolean;
}) {
  const { t } = useLocale();
  const [month, setMonth] = useState(currentMonth);
  const [page, setPage] = useState(1);
  const [id, setId] = useState("");
  const list = useTuitionQuery(
    useCallback(async () => {
      if (!month) return undefined;
      return apiClient<{ items: InvoiceSummary[]; totalPages: number }>(
        `${root}?${new URLSearchParams({ billingMonth: month, page: String(page) })}`,
        { token },
      );
    }, [token, month, page]),
  );
  return (
    <div className="tuition-stack">
      <section
        className="tuition-card tuition-bar"
        aria-label={t("Payment filters")}
      >
        <label>
          {t("Payment billing month")}
          <input
            type="month"
            value={month}
            onChange={(event) => {
              setMonth(event.target.value);
              setPage(1);
              setId("");
            }}
          />
        </label>
        <button
          type="button"
          onClick={() => {
            setId("");
            list.reload();
          }}
        >
          {t("Refresh payments")}
        </button>
      </section>
      <div className="tuition-invoice-grid">
        <section
          className="tuition-card"
          aria-label={t("Invoices for payment tracking")}
        >
          <h3>{t("Invoices for payment tracking")}</h3>
          <LoadState
            error={list.error}
            loading={list.loading}
            retry={list.reload}
          />
          {list.data?.items.length === 0 && (
            <p>{t("No invoices available for this month.")}</p>
          )}
          <ul className="tuition-list">
            {list.data?.items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  aria-pressed={id === item.id}
                  onClick={() => setId(item.id)}
                >
                  <span>
                    <strong>{item.studentNameSnapshot}</strong>
                    <small>
                      {item.studentCodeSnapshot} ·{" "}
                      {item.status === "VOIDED" ? t("Voided") : t("Finalized")}
                    </small>
                  </span>
                  <strong>{formatVnd(item.totalVnd)}</strong>
                </button>
              </li>
            ))}
          </ul>
          <Pagination
            page={page}
            totalPages={list.data?.totalPages ?? page}
            onPage={setPage}
          />
        </section>
        {id && (
          <SelectedPayments key={id} token={token} admin={admin} id={id} />
        )}
      </div>
    </div>
  );
}
