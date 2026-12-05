import type { RequestHandler } from "express";
import { auditActor } from "../lib/audit-context.js";
import { getPrisma } from "../lib/prisma.js";
import { HttpError } from "../utils/http-error.js";
import { verifyAccessToken } from "../auth/token.js";

export type AuthUser = {
  id: string;
  fullName: string;
  email: string;
  role: "ADMIN" | "TEACHER";
  teacherId: string | null;
  language?: "en" | "vi";
  theme?: "dark" | "light";
};

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
    }
  }
}

export const requireAuth: RequestHandler = async (req, _res, next) => {
  try {
    const header = req.header("authorization");
    if (!header || !/^Bearer\s+\S+$/.test(header))
      throw new HttpError(401, "Authentication required");
    let claims: Awaited<ReturnType<typeof verifyAccessToken>>;
    try {
      claims = await verifyAccessToken(header.replace(/^Bearer\s+/i, ""));
    } catch {
      throw new HttpError(401, "Authentication required");
    }
    const user = await getPrisma().user.findUnique({
      where: { id: claims.userId },
      select: {
        isActive: true,
        authVersion: true,
        language: true,
        theme: true,
        registrationStatus: true,
        id: true,
        fullName: true,
        email: true,
        role: true,
        teacherProfile: { select: { id: true } },
      },
    });
    if (
      !user ||
      !user.isActive ||
      (user.authVersion ?? 0) !== claims.authVersion ||
      user.registrationStatus !== "APPROVED" ||
      (user.role !== "TEACHER" && user.role !== "ADMIN")
    )
      throw new HttpError(401, "Authentication required");
    req.authUser = {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      language: user.language,
      theme: user.theme,
      teacherId: user.teacherProfile?.id ?? null,
    };
    auditActor.run({ id: user.id, fullName: user.fullName }, next);
  } catch (error) {
    next(error);
  }
};

export function requireRole(
  ...allowed: Array<AuthUser["role"]>
): RequestHandler {
  return (req, _res, next) => {
    if (!req.authUser)
      return next(new HttpError(401, "Authentication required"));
    if (!allowed.includes(req.authUser.role))
      return next(new HttpError(403, "Forbidden"));
    next();
  };
}

// Use after requireAuth: deny cross-teacher access even if a valid token exists.
export function assertCanManageTeacher(
  requestUser: AuthUser,
  teacherId: string,
): void {
  if (requestUser.role !== "ADMIN" && requestUser.teacherId !== teacherId) {
    throw new HttpError(403, "Forbidden");
  }
}
