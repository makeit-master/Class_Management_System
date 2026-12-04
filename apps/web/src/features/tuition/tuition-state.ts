import { useEffect, useRef, useState } from "react";

const locale = "en-GB";
const timeZone = "Asia/Ho_Chi_Minh";
const currency = new Intl.NumberFormat(locale, {
  style: "currency",
  currency: "VND",
});
const dateTime = new Intl.DateTimeFormat(locale, {
  timeZone,
  dateStyle: "medium",
  timeStyle: "short",
});
const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});
export const formatVnd = (value: string) => currency.format(BigInt(value));
export const formatDate = (value: string) => dateTime.format(new Date(value));
export const localInput = (value: string | null) =>
  value ? clock.format(new Date(value)).replace(" ", "T") : "";
export const currentMonth = () =>
  localInput(new Date().toISOString()).slice(0, 7);
export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Request failed.";

export function useTuitionQuery<T>(load: () => Promise<T>) {
  const [version, setVersion] = useState(0);
  const [result, setResult] = useState<{
    load: typeof load;
    version: number;
    data?: T;
    error?: string;
  }>();
  useEffect(() => {
    let current = true;
    void load().then(
      (data) => {
        if (current) setResult({ load, version, data });
      },
      (error: unknown) => {
        if (current) setResult({ load, version, error: errorMessage(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [load, version]);
  const visible =
    result?.load === load && result.version === version ? result : undefined;
  return {
    data: visible?.data,
    error: visible?.error,
    loading: !visible,
    reload: () => setVersion((n) => n + 1),
  };
}

export function useTuitionAction() {
  const locked = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(task: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setError("");
    setBusy(true);
    try {
      await task();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
