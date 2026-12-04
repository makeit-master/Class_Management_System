export function LoadState({
  error,
  loading,
  retry,
}: {
  error?: string;
  loading: boolean;
  retry: () => void;
}) {
  if (error)
    return (
      <div className="tuition-error" role="alert">
        {error}{" "}
        <button type="button" onClick={retry}>
          Retry
        </button>
      </div>
    );
  return loading ? <p role="status">Loading…</p> : null;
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
  if (totalPages < 2 && page <= 1) return null;
  return (
    <div className="tuition-actions">
      <button
        type="button"
        onClick={() => onPage(page - 1)}
        disabled={page <= 1}
      >
        Previous
      </button>
      <span>
        Page {page} of {Math.max(totalPages, 1)}
      </span>
      <button
        type="button"
        onClick={() => onPage(page + 1)}
        disabled={page >= totalPages}
      >
        Next
      </button>
    </div>
  );
}
