import { useLocale } from "../../lib/i18n";
import { useState } from "react";
import { ReceiptText } from "lucide-react";
import { useAuth } from "../../auth/auth-context";
import InvoicesPanel from "./InvoicesPanel";
import DiscountsPanel from "./DiscountsPanel";
import PaymentsPanel from "./PaymentsPanel";
import ExportsPanel from "./ExportsPanel";
import TrialsPanel from "./TrialsPanel";
import "./TuitionPage.css";

const sections = [
  "Invoices",
  "Payments",
  "Free trials",
  "Discount codes",
  "Exports",
] as const;

export default function TuitionPage() {
  const { t } = useLocale();
  const { user, token } = useAuth();
  const admin = user?.role === "ADMIN";
  const [section, setSection] = useState<(typeof sections)[number]>(
    admin ? "Invoices" : "Free trials",
  );
  if (!token || !user) return null;
  const active =
    admin || section === "Exports" || section === "Payments"
      ? section
      : "Free trials";

  return (
    <div className="tuition-page">
      <header className="tuition-heading">
        <div className="tuition-icon">
          <ReceiptText aria-hidden="true" size={23} />
        </div>
        <div>
          <h2>{t("Tuition")}</h2>
          <p>
            {admin
              ? t("Review monthly invoices, free trials, and discounts.")
              : t("View free trials and export tuition records for your assigned classes.")}
          </p>
        </div>
      </header>
      <nav className="tuition-tabs" aria-label={t("Tuition sections")}>
        {sections
          .filter(
            (name) =>
              admin ||
              name === "Free trials" ||
              name === "Exports" ||
              name === "Payments",
          )
          .map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={active === name}
              onClick={() => setSection(name)}
            >
              {t(name)}
            </button>
          ))}
      </nav>
      {active === "Payments" && <PaymentsPanel token={token} admin={admin} />}
      {active === "Exports" && <ExportsPanel token={token} admin={admin} />}
      {active === "Invoices" && <InvoicesPanel token={token} />}
      {active === "Discount codes" && <DiscountsPanel token={token} />}
      {active === "Free trials" && <TrialsPanel token={token} admin={admin} />}
    </div>
  );
}
