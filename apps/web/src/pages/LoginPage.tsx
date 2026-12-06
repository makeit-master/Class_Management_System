import { useLocale } from "../lib/i18n";
import { useState, type FormEvent } from "react";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { useAuth } from "../auth/auth-context";
import { ApiError } from "../lib/api-client";
import "../styles/pages/LoginPage.css";
import GoogleSignIn from "./GoogleSignIn";
import { Link } from "react-router-dom";

function loginErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) return "Incorrect email or password.";
    if (error.status === 0 || error.code === "NETWORK_ERROR") {
      return "Cannot connect to the server. Please try again.";
    }
    if (error.status >= 500) return "Server error. Please try again later.";
    if (error.status === 429)
      return "Too many attempts. Please try again later.";
    return error.message;
  }
  return error instanceof Error
    ? error.message
    : "Sign in failed. Please try again.";
}

export default function LoginPage() {
  const { errorText, t } = useLocale();
  const { login, sessionNotice, clearSessionNotice } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [help, setHelp] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setError("");
    setHelp("");
    clearSessionNotice();
    setLoading(true);
    try {
      await login(email, password);
    } catch (caught) {
      setError(loginErrorMessage(caught));
    } finally {
      setLoading(false);
    }
  }

  const sessionMessage =
    sessionNotice === "expired"
      ? "Your session has expired. Please sign in again."
      : sessionNotice === "unauthorized"
        ? "Your session is no longer valid. Please sign in again."
        : sessionNotice === "password-changed"
          ? "Password changed. Sign in with your new password."
          : null;

  return (
    <>
      <h1>{t("A brighter day starts here.")}</h1>
      <p className="cf-login__subtitle">
        {t("Welcome back. Let’s make learning flow.")}
      </p>

      {sessionMessage && (
        <p className="cf-login__help" role="status">
          {t(sessionMessage)}
        </p>
      )}

      <form onSubmit={handleSubmit}>
        <label htmlFor="teacher-email">
          {t("Email address")}
          <input
            id="teacher-email"
            type="email"
            autoComplete="username"
            placeholder="you@school.edu"
            required
            disabled={loading}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>

        <label htmlFor="teacher-password">
          {t("Password")}
          <input
            id="teacher-password"
            type="password"
            autoComplete="current-password"
            placeholder={t("Enter your password")}
            required
            disabled={loading}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>

        <div className="cf-login__options">
          <label title={t("Persistent login is not supported in this milestone")}>
            <input type="checkbox" disabled />
            {t("Remember me")}
          </label>
          <button
            type="button"
            onClick={() => {
              setHelp(
                "Please contact your school IT administrator to reset your password.",
              );
              setError("");
            }}
          >
            {t("Forgot password?")}
          </button>
        </div>

        {error && (
          <p className="cf-login__error" role="alert">
            {errorText(error)}
          </p>
        )}
        {help && (
          <p className="cf-login__help" role="status">
            {help}
          </p>
        )}

        <button className="cf-login__submit" type="submit" disabled={loading}>
          {loading ? t("Signing in…") : t("Sign in")}
          {!loading && <ArrowRight size={17} />}
        </button>
      </form>

      <div className="cf-auth__divider">
        <span>{t("or continue with")}</span>
      </div>
      <GoogleSignIn />
      <p className="cf-auth__links">
        {t("Don't have an account?")}{" "} <Link to="/register">{t("Sign up")}</Link>
      </p>
      <p className="cf-auth__status-link">
        <Link to="/registration-status">{t("Check registration status")}</Link>
      </p>
      <p className="cf-login__security">
        <ShieldCheck size={14} />{t("A secure space for your school community.")}
      </p>
    </>
  );
}
