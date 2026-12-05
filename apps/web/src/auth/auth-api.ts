import { apiClient } from "../lib/api-client";

export type AuthUser = {
  id: string;
  email: string;
  fullName: string;
  role: "TEACHER" | "ADMIN";
  language?: "en" | "vi";
  theme?: "dark" | "light";
};

export async function loginRequest(
  email: string,
  password: string,
): Promise<string> {
  const data = await apiClient<{
    accessToken?: string;
    token?: string;
  }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });

  const token = data.accessToken ?? data.token;

  if (!token) {
    throw new Error("Login response did not include an access token.");
  }

  return token;
}

export async function meRequest(token: string): Promise<AuthUser> {
  const data = await apiClient<{ user: AuthUser }>("/auth/me", { token });

  if (!data.user || !["TEACHER", "ADMIN"].includes(data.user.role)) {
    throw new Error("This account cannot access ClassFlow.");
  }

  return data.user;
}

export type AccountUpdate = Partial<
  Pick<AuthUser, "fullName" | "language" | "theme">
>;

export async function updateAccountRequest(
  token: string,
  update: AccountUpdate,
) {
  const result = await apiClient<{ user: AuthUser }>("/auth/me", {
    token,
    method: "PATCH",
    body: JSON.stringify(update),
  });
  return result.user;
}

export function changePasswordRequest(
  token: string,
  currentPassword: string,
  newPassword: string,
) {
  return apiClient<void>("/auth/me/password", {
    token,
    method: "POST",
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}
