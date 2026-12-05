import { useContext, useSyncExternalStore } from "react";
import { AuthContext } from "../auth/auth-context";
import { vietnamese } from "./vi";

const storageKey = "classflow_language";
const languageEvent = "classflow-language";
type Language = "en" | "vi";
type Params = Record<string, string | number>;
export type Translate = (message: string, values?: Params | string) => string;

function browserLanguage(): Language {
  try {
    return localStorage.getItem(storageKey) === "vi" ? "vi" : "en";
  } catch {
    return "en";
  }
}

function subscribe(listener: () => void) {
  window.addEventListener(languageEvent, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(languageEvent, listener);
    window.removeEventListener("storage", listener);
  };
}

export function setBrowserLanguage(language: Language) {
  try {
    localStorage.setItem(storageKey, language);
    window.dispatchEvent(new Event(languageEvent));
  } catch {
    // Account preferences still work when browser storage is unavailable.
  }
}

function translator(language: Language): Translate {
  return (message, values) => {
    const translated = language === "vi"
      ? (typeof values === "string" ? values : lookup(message)) ?? message
      : message;
    return typeof values === "object"
      ? translated.replace(/\{(\w+)\}/g, (token, key: string) => String(values[key] ?? token))
      : translated;
  };
}

const english = translator("en");
const vietnameseText = translator("vi");

export function useLocale() {
  const auth = useContext(AuthContext);
  const preferred = useSyncExternalStore<Language>(subscribe, browserLanguage, () => "en");
  const language = auth?.user ? (auth.user.language ?? "en") : preferred;
  return {
    language,
    locale: language === "vi" ? "vi-VN" : "en-GB",
    t: language === "vi" ? vietnameseText : english,
    errorText: language === "vi" ? localizeVietnameseError : preserveError,
  };
}

function lookup(message: string): string | undefined {
  return Object.hasOwn(vietnamese, message) ? vietnamese[message] : undefined;
}

function preserveError(message?: string | null) {
  return message ?? "";
}

function localizeVietnameseError(message?: string | null) {
  return message ? lookup(message) ?? vietnamese["Requests could not be completed."] : "";
}
