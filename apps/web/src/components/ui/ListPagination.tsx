import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale } from "../../lib/i18n";
import "../../styles/components/ui/ListPagination.css";

type ListPaginationProps = {
  label: string;
  summary: string;
  page: number;
  totalPages?: number;
  hasNext?: boolean;
  onPageChange: (page: number) => void;
};

export default function ListPagination({
  label, summary, page, totalPages, hasNext, onPageChange,
}: ListPaginationProps) {
  const { t } = useLocale();
  const canGoNext = totalPages === undefined ? hasNext : page < totalPages;

  return (
    <nav className="list-pagination" aria-label={label}>
      <span className="list-pagination-summary">{summary}</span>
      <div className="list-pagination-controls">
        <button
          className="list-pagination-button"
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft size={15} aria-hidden="true" />
          {t("Previous")}
        </button>
        <span className="list-pagination-number" aria-current="page">
          {totalPages === undefined ? `${t("Page")} ${page}` : `${page} / ${totalPages}`}
        </span>
        <button
          className="list-pagination-button"
          type="button"
          disabled={!canGoNext}
          onClick={() => onPageChange(page + 1)}
        >
          {t("Next")}
          <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
