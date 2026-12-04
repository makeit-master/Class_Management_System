import { useState } from "react";
import { ReceiptText } from "lucide-react";
import { useAuth } from "../../auth/auth-context";
import InvoicesPanel from "./InvoicesPanel";
import DiscountsPanel from "./DiscountsPanel";
import TrialsPanel from "./TrialsPanel";
import "./TuitionPage.css";

const sections = ["Invoices", "Free trials", "Discount codes"] as const;

export default function TuitionPage() {
  const { user, token } = useAuth();
  const admin = user?.role === "ADMIN";
  const [section, setSection] = useState<(typeof sections)[number]>(
    admin ? "Invoices" : "Free trials",
  );
  if (!token || !user) return null;
  const active = admin ? section : "Free trials";

  return (
    <div className="tuition-page">
      <header className="tuition-heading">
        <div className="tuition-icon">
          <ReceiptText aria-hidden="true" size={23} />
        </div>
        <div>
          <h2>Tuition</h2>
          <p>
            {admin
              ? "Review monthly invoices, free trials, and discounts."
              : "View free trials for your assigned classes."}
          </p>
        </div>
      </header>
      {admin && (
        <nav className="tuition-tabs" aria-label="Tuition sections">
          {sections.map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={active === name}
              onClick={() => setSection(name)}
            >
              {name}
            </button>
          ))}
        </nav>
      )}
      {active === "Invoices" && <InvoicesPanel token={token} />}
      {active === "Discount codes" && <DiscountsPanel token={token} />}
      {active === "Free trials" && <TrialsPanel token={token} admin={admin} />}
    </div>
  );
}
