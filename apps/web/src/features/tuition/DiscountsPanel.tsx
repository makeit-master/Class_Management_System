import { useLocale } from "../../lib/i18n";
import { useCallback, useState } from "react";
import {
  listDiscounts,
  saveDiscount,
  type Discount,
  type DiscountInput,
} from "./tuition.api";
import { LoadState } from "./tuition-controls";
import { formatDate, useTuitionAction, useTuitionQuery } from "./tuition-state";

const vietnamOffset = 7 * 60 * 60 * 1000;
const localValue = (date: string | null) =>
  date
    ? new Date(Date.parse(date) + vietnamOffset).toISOString().slice(0, -1)
    : "";
const toUtc = (local: string) =>
  local ? new Date(`${local}+07:00`).toISOString() : null;

function DiscountForm({
  initial,
  onSave,
}: {
  initial?: Discount;
  onSave: (input: DiscountInput) => void;
}) {
  const { t } = useLocale();
  const [type, setType] = useState<DiscountInput["type"]>(
    initial?.type ?? "PERCENTAGE",
  );
  return (
    <form
      className="tuition-form"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const text = (name: string) => String(fields.get(name) ?? "").trim();
        const limit = (name: string) =>
          text(name) ? Number(text(name)) : null;
        onSave({
          code: text("code"),
          name: text("name"),
          description: text("description") || null,
          type,
          value: text("value"),
          validFrom: toUtc(text("validFrom")),
          validUntil: toUtc(text("validUntil")),
          globalUsageLimit: limit("global"),
          perStudentUsageLimit: limit("student"),
          isActive: fields.has("active"),
        });
      }}
    >
      <div className="tuition-fields">
        <label>
          {t("Code")}
          <input
            name="code"
            required
            pattern="[A-Za-z0-9_\-]+"
            defaultValue={initial?.code}
          />
        </label>
        <label>
          {t("Name")}
          <input name="name" required defaultValue={initial?.name} />
        </label>
        <label>
          {t("Type")}
          <select
            value={type}
            onChange={(event) =>
              setType(
                event.target.value === "FIXED_AMOUNT"
                  ? "FIXED_AMOUNT"
                  : "PERCENTAGE",
              )
            }
          >
            <option value="PERCENTAGE">{t("Percentage")}</option>
            <option value="FIXED_AMOUNT">{t("Fixed amount")}</option>
          </select>
        </label>
        <label>
          {type === "PERCENTAGE" ? t("Value (%)") : t("Value (VND)")}
          <input
            name="value"
            required
            inputMode="decimal"
            pattern={
              type === "PERCENTAGE"
                ? "[0-9]{1,20}(\\.[0-9]{1,4})?"
                : "[0-9]{1,20}"
            }
            defaultValue={initial?.value}
          />
        </label>
        <label>
          {t("Valid from (Vietnam time)")}
          <input
            name="validFrom"
            type="datetime-local"
            step=".001"
            defaultValue={localValue(initial?.validFrom ?? null)}
          />
        </label>
        <label>
          {t("Valid until (Vietnam time)")}
          <input
            name="validUntil"
            type="datetime-local"
            step=".001"
            defaultValue={localValue(initial?.validUntil ?? null)}
          />
        </label>
        <label>
          {t("Total usage limit")}
          <input
            name="global"
            type="number"
            min={1}
            max={2147483647}
            defaultValue={initial?.globalUsageLimit ?? ""}
          />
        </label>
        <label>
          {t("Usage limit per student")}
          <input
            name="student"
            type="number"
            min={1}
            max={2147483647}
            defaultValue={initial?.perStudentUsageLimit ?? ""}
          />
        </label>
      </div>
      <label>
        {t("Description")}
        <textarea
          name="description"
          defaultValue={initial?.description ?? ""}
        />
      </label>
      <label className="tuition-check">
        <input
          type="checkbox"
          name="active"
          defaultChecked={initial?.isActive ?? true}
        />{" "}
        {t("Active")}
      </label>
      <button className="tuition-primary">
        {initial ? t("Save discount code") : t("Create discount code")}
      </button>
    </form>
  );
}

export default function DiscountsPanel({ token }: { token: string }) {
  const { errorText, t } = useLocale();
  const [editing, setEditing] = useState<Discount | null>();
  const [notice, setNotice] = useState("");
  const list = useTuitionQuery(
    useCallback(() => listDiscounts(token), [token]),
  );
  const action = useTuitionAction();
  return (
    <fieldset className="tuition-stack" disabled={action.busy}>
      <section className="tuition-card" aria-label={t("Discount code list")}>
        <div className="tuition-bar">
          <h3>{t("Discount codes")}</h3>
          <button
            className="tuition-primary"
            type="button"
            onClick={() => {
              setEditing(null);
              setNotice("");
            }}
          >
            {t("New discount code")}
          </button>
        </div>
        <LoadState
          error={list.error}
          loading={list.loading}
          retry={list.reload}
        />
        {list.data?.length === 0 && <p>{t("No discount codes yet.")}</p>}
        <ul className="tuition-list">
          {list.data?.map((code) => (
            <li key={code.id}>
              <button
                type="button"
                aria-pressed={editing?.id === code.id}
                onClick={() => {
                  setEditing(code);
                  setNotice("");
                }}
              >
                <span>
                  <strong>
                    {code.code} · {code.name}
                  </strong>
                  <small>
                    {code.type === "PERCENTAGE"
                      ? `${code.value}%`
                      : `${code.value} VND`}{" "}
                    · {code.isActive ? t("Active") : t("Inactive")}
                  </small>
                </span>
                {code.validUntil && (
                  <small>
                    {t("Until")} {formatDate(code.validUntil)}
                  </small>
                )}
              </button>
            </li>
          ))}
        </ul>
      </section>
      {action.error && (
        <p role="alert" className="tuition-error">
          {errorText(action.error)}
        </p>
      )}
      {notice && <p role="status">{t(notice)}</p>}
      {editing !== undefined && (
        <section className="tuition-card">
          <div className="tuition-bar">
            <h3>
              {editing ? t("Edit discount code") : t("New discount code")}
            </h3>
            <button type="button" onClick={() => setEditing(undefined)}>
              {t("Cancel")}
            </button>
          </div>
          <DiscountForm
            key={editing?.id ?? "new"}
            initial={editing ?? undefined}
            onSave={(input) =>
              void action.run(async () => {
                await saveDiscount(token, input, editing?.id);
                list.reload();
                setEditing(undefined);
                setNotice("Discount code saved.");
              })
            }
          />
        </section>
      )}
    </fieldset>
  );
}
