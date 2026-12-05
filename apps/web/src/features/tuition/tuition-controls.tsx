import { useLocale } from "../../lib/i18n";
export function LoadState({
  error,
  loading,
  retry,
}: {
  error?: string;
  loading: boolean;
  retry: () => void;
}) {
  const { errorText, t } = useLocale();
  if (error)
    return (
      <div className="tuition-error" role="alert">
        {errorText(error)}{" "}
        <button type="button" onClick={retry}>
          {t("Retry")}
        </button>
      </div>
    );
  return loading ? <p role="status">{t("Loading…")}</p> : null;
}

export function Pagination({
  page,
  totalPages,
  onPage,
}: {
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
}) {
  const { t } = useLocale();
  if (totalPages < 2 && page <= 1) return null;
  return (
    <div className="tuition-actions">
      <button
        type="button"
        onClick={() => onPage(page - 1)}
        disabled={page <= 1}
      >
        {t("Previous")}
      </button>
      <span>
        {t("Page")}{" "}{page}{" "}{t("of")}{" "}{Math.max(totalPages, 1)}
      </span>
      <button
        type="button"
        onClick={() => onPage(page + 1)}
        disabled={page >= totalPages}
      >
        {t("Next")}
      </button>
    </div>
  );
}
