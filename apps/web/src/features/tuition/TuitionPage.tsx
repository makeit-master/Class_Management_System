import { useLocale } from "../../lib/i18n";
import { useState } from "react";
import { useAuth } from "../../auth/auth-context";
import InvoicesPanel from "./InvoicesPanel";
import DiscountsPanel from "./DiscountsPanel";
import PaymentsPanel from "./PaymentsPanel";
import ExportsPanel from "./ExportsPanel";
import TrialsPanel from "./TrialsPanel";
import "../../styles/features/tuition/TuitionPage.css";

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
    <div className="tuition-page workspace-panel">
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
      <div className="tuition-content">
      {active === "Payments" && <PaymentsPanel token={token} admin={admin} />}
      {active === "Exports" && <ExportsPanel token={token} admin={admin} />}
      {active === "Invoices" && <InvoicesPanel token={token} />}
      {active === "Discount codes" && <DiscountsPanel token={token} />}
      {active === "Free trials" && <TrialsPanel token={token} admin={admin} />}
      </div>
    </div>
  );
}
