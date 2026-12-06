import { useLocale } from "../../lib/i18n";
import { useCallback, useState } from "react";
import { Download } from "lucide-react";
import { apiClient, apiDownload } from "../../lib/api-client";
import {
  currentMonth,
  formatVnd,
  useTuitionAction,
  useTuitionQuery,
} from "./tuition-state";
import { LoadState, Pagination } from "./tuition-controls";

type ExportableInvoice = {
  id: string;
  invoiceNumber: string;
  studentNameSnapshot: string;
  studentCodeSnapshot: string;
  totalVnd: string;
};

const path = "/tuition-exports";

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ExportsPanel({
  token,
  admin,
}: {
  token: string;
  admin: boolean;
}) {
  const { errorText, t } = useLocale();
  const [month, setMonth] = useState(currentMonth);
  const [page, setPage] = useState(1);
  const list = useTuitionQuery(
    useCallback(async () => {
      if (!month) return undefined;
      return apiClient<{ items: ExportableInvoice[]; totalPages: number }>(
        `${path}/invoices?${new URLSearchParams({ billingMonth: month, page: String(page) })}`,
        { token },
      );
    }, [token, month, page]),
  );
  const action = useTuitionAction();

  return (
    <fieldset className="tuition-stack" disabled={action.busy}>
      <section className="tuition-card" aria-label={t("Monthly export")}>
        <div className="tuition-bar">
          <label>
            {t("Export month")}
            <input
              type="month"
              value={month}
              onChange={(event) => {
                setMonth(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <button
            type="button"
            className="tuition-primary"
            disabled={!month}
            onClick={() =>
              void action.run(async () => {
                const blob = await apiDownload(
                  `${path}/monthly.csv?billingMonth=${encodeURIComponent(month)}`,
                  token,
                  "text/csv",
                );
                download(blob, `classflow-tuition-${month}.csv`);
              })
            }
          >
            <Download size={15} aria-hidden="true" />{" "}
            {t("Download monthly CSV")}
          </button>
        </div>
        <p>
          {admin
            ? t("Includes all finalized invoices in the selected month.")
            : t(
                "Includes line items for your assigned classes. For shared invoices the CSV shows class subtotals only.",
              )}
        </p>
      </section>
      {action.error && (
        <p role="alert" className="tuition-error">
          {errorText(action.error)}
        </p>
      )}
      {action.busy && <p role="status">{t("Preparing download…")}</p>}
      <section
        className="tuition-card"
        aria-label={t("Finalized invoice PDF downloads")}
      >
        <h3>{t("Finalized invoices")}</h3>
        {!admin && (
          <p>
            {t(
              "PDF is available when every class on the invoice is assigned to you.",
            )}
          </p>
        )}
        <LoadState
          error={list.error}
          loading={list.loading}
          retry={list.reload}
        />
        {list.data?.items.length === 0 && (
          <p>{t("No downloadable invoices for this month.")}</p>
        )}
        {!!list.data?.items.length && (
          <div className="workspace-table-scroll">
            <table className="workspace-table tuition-invoice-table">
              <thead>
                <tr>
                  <th scope="col">{t("Finalized invoices")}</th>
                  <th scope="col">{t("Total")}</th>
                  <th scope="col">{t("Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((invoice) => (
                  <tr key={invoice.id}>
                    <td>
                      <strong>{invoice.studentNameSnapshot}</strong>
                      <small>{invoice.studentCodeSnapshot} · {invoice.invoiceNumber}</small>
                    </td>
                    <td>{formatVnd(invoice.totalVnd)}</td>
                    <td>
                      <button
                        type="button"
                        className="directory-row-action"
                        aria-label={t("Download PDF for {name}", { name: invoice.studentNameSnapshot })}
                        onClick={() =>
                          void action.run(async () => {
                            const blob = await apiDownload(
                              `${path}/invoices/${encodeURIComponent(invoice.id)}/pdf`,
                              token,
                              "application/pdf",
                            );
                            download(blob, `classflow-invoice-${invoice.id}.pdf`);
                          })
                        }
                      >
                        {t("Download PDF")}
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
    </fieldset>
  );
}
