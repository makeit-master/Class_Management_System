import { useLocale } from "../lib/i18n";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import {
  loginRequest,
  meRequest,
  updateAccountRequest,
  type AccountUpdate,
  type AuthUser,
} from "./auth-api";

import { AuthContext, type SessionNotice } from "./auth-context";

import { setUnauthorizedHandler } from "../lib/api-client";

const TOKEN_STORAGE_KEY = "classflow_access_token";

// ============================================================
// HELPERS
// ============================================================

// Read JWT expiry for client-side UI checks.
// The backend remains responsible for verifying the JWT.
function getTokenExpiry(token: string): number | null {
  try {
    const payload = token.split(".")[1];

    if (!payload) {
      return null;
    }

    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");

    const decoded = JSON.parse(atob(base64)) as {
      exp?: unknown;
    };

    if (typeof decoded.exp !== "number" || !Number.isFinite(decoded.exp)) {
      return null;
    }

    return decoded.exp * 1000;
  } catch {
    return null;
  }
}

function readStoredToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveStoredToken(token: string): void {
  sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
}

function removeStoredToken(): void {
  try {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // Storage may be unavailable in some environments.
  }
}

// ============================================================
// AUTH PROVIDER
// ============================================================

export function AuthProvider({ children }: { children: ReactNode }) {
  const { t } = useLocale();
  const [user, setUser] = useState<AuthUser | null>(null);

  const [token, setToken] = useState<string | null>(null);

  const [sessionNotice, setSessionNotice] = useState<SessionNotice>(null);

  const [isInitializing, setIsInitializing] = useState(true);

  // ==========================================================
  // END SESSION
  // ==========================================================

  const endSession = useCallback((reason: SessionNotice) => {
    removeStoredToken();

    setToken(null);
    setUser(null);
    setSessionNotice(reason);
  }, []);

  const logout = useCallback(() => {
    endSession(null);
  }, [endSession]);

  const passwordChanged = () => endSession("password-changed");

  async function updateAccount(update: AccountUpdate) {
    if (!token || !user) throw new Error("Authentication required");
    const updated = await updateAccountRequest(token, update);
    // Apply only fields written by this request so independent saves can overlap.
    setUser((current) =>
      current?.id === updated.id
        ? {
            ...current,
            ...(update.fullName !== undefined && {
              fullName: updated.fullName,
            }),
            ...(update.language !== undefined && {
              language: updated.language,
            }),
            ...(update.theme !== undefined && { theme: updated.theme }),
          }
        : current,
    );
  }

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  // ==========================================================
  // RESTORE SESSION AFTER PAGE REFRESH
  // ==========================================================

  useEffect(() => {
    let cancelled = false;

    async function restoreSession(): Promise<void> {
      const storedToken = readStoredToken();

      // No previous session.
      if (!storedToken) {
        if (!cancelled) {
          setIsInitializing(false);
        }

        return;
      }

      // Reject expired tokens before contacting the API.
      const expiresAt = getTokenExpiry(storedToken);

      if (expiresAt === null || expiresAt <= Date.now()) {
        if (!cancelled) {
          endSession(expiresAt === null ? null : "expired");
          setIsInitializing(false);
        }

        return;
      }

      try {
        // Server validates the stored JWT.
        const currentUser = await meRequest(storedToken);

        if (currentUser.role !== "ADMIN" && currentUser.role !== "TEACHER") {
          throw new Error("Access denied");
        }

        if (cancelled) {
          return;
        }

        // Token may expire during the request.
        if (expiresAt <= Date.now()) {
          endSession("expired");
          return;
        }

        setToken(storedToken);
        setUser(currentUser);
        setSessionNotice(null);
      } catch {
        if (cancelled) {
          return;
        }

        endSession("unauthorized");
      } finally {
        if (!cancelled) {
          setIsInitializing(false);
        }
      }
    }

    void restoreSession();

    return () => {
      cancelled = true;
    };
  }, [endSession]);

  // ==========================================================
  // LOGIN
  // ==========================================================

  async function login(email: string, password: string): Promise<void> {
    const accessToken = await loginRequest(email.trim(), password);

    const currentUser = await meRequest(accessToken);

    if (currentUser.role !== "ADMIN" && currentUser.role !== "TEACHER") {
      throw new Error("Access denied");
    }

    const expiresAt = getTokenExpiry(accessToken);

    if (expiresAt === null || expiresAt <= Date.now()) {
      throw new Error("The session has already expired or is invalid.");
    }

    // Persist the token before updating React state.
    saveStoredToken(accessToken);

    setSessionNotice(null);
    setToken(accessToken);
    setUser(currentUser);
  }

  // ==========================================================
  // GLOBAL 401 HANDLER
  // ==========================================================

  useEffect(() => {
    if (!token) {
      setUnauthorizedHandler(null);
      return;
    }

    setUnauthorizedHandler((rejectedToken) => {
      // Ignore a 401 from an older token.
      if (rejectedToken === token) {
        endSession("unauthorized");
      }
    });

    return () => {
      setUnauthorizedHandler(null);
    };
  }, [token, endSession]);

  // ==========================================================
  // AUTO LOGOUT WHEN JWT EXPIRES
  // ==========================================================

  useEffect(() => {
    if (!token) {
      return;
    }

    const expiresAt = getTokenExpiry(token);

    let timeout: number | undefined;

    const checkExpiry = () => {
      const remaining = expiresAt === null ? 0 : expiresAt - Date.now();

      if (remaining <= 0) {
        endSession("expired");
        return;
      }

      timeout = window.setTimeout(
        checkExpiry,
        Math.min(remaining, 2_147_483_647),
      );
    };

    // Check asynchronously to avoid synchronous
    // state updates inside the effect.
    timeout = window.setTimeout(checkExpiry, 0);

    return () => {
      if (timeout !== undefined) {
        window.clearTimeout(timeout);
      }
    };
  }, [token, endSession]);

  // ==========================================================
  // WAIT FOR SESSION RESTORATION
  // ==========================================================

  if (isInitializing) {
    return (
      <div
        role="status"
        style={{
          minHeight: "100vh",
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          background: "#15151a",
          color: "#f3f3f5",
          fontFamily: "inherit",
          fontSize: "14px",
        }}
      >
        {t("Restoring your ClassFlow session...")}
      </div>
    );
  }

  // ==========================================================
  // PROVIDER
  // ==========================================================

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        sessionNotice,
        isInitializing,
        clearSessionNotice,
        login,
        logout,
        passwordChanged,
        updateAccount,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
