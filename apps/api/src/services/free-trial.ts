import type { Prisma } from "../../generated/prisma/client.js";
import { getPrisma } from "../lib/prisma.js";
import type { AuthUser } from "../middleware/require-auth.js";
import { HttpError } from "../utils/http-error.js";
import { inClass } from "../utils/grade-class-scope.js";

export type FreeTrialStatusFilter = "ALL" | "ACTIVE" | "REVOKED";

export type FreeTrialDto = {
  id: string;
  enrollmentId: string;
  classId: string;
  sessionId: string;
  reason: string;
  isOverride: boolean;
  createdById: string;
  createdAt: Date;
  revokedById: string | null;
  revokedAt: Date | null;
  revocationReason: string | null;
  consumed: boolean;
  lockedByInvoice: boolean;
  student: {
    id: string;
    studentCode: string;
    fullName: string;
  };
  session: {
    id: string;
    startsAt: Date;
    endsAt: Date;
    status: "SCHEDULED" | "COMPLETED" | "CANCELLED";
  };
};

type FreeTrialRow = {
  id: string;
  enrollmentId: string;
  classId: string;
  sessionId: string;
  reason: string;
  isOverride: boolean;
  createdById: string;
  createdAt: Date;
  revokedById: string | null;
  revokedAt: Date | null;
  revocationReason: string | null;
  enrollment: {
    student: {
      id: string;
      studentCode: string;
      fullName: string;
    };
  };
  session: {
    id: string;
    startsAt: Date;
    endsAt: Date;
    status: "SCHEDULED" | "COMPLETED" | "CANCELLED";
    attendance: Array<{ status: "PRESENT" | "ABSENT" }>;
  };
  snapshots: Array<{
    invoiceItem: {
      invoice: {
        status: "DRAFT" | "FINALIZED" | "VOIDED";
      };
    };
  }>;
};

const DEFAULT_FREE_TRIAL_LIMIT = 1;

function mapFreeTrialRow(row: FreeTrialRow): FreeTrialDto {
  const lockedByInvoice = row.snapshots.some(
    (s) => s.invoiceItem.invoice.status === "FINALIZED",
  );
  const attendedPresent =
    row.session.status === "COMPLETED" &&
    row.session.attendance[0]?.status === "PRESENT";
  const consumed =
    row.snapshots.some((s) => s.invoiceItem.invoice.status !== "DRAFT") ||
    (row.revokedAt === null && attendedPresent);

  return {
    id: row.id,
    enrollmentId: row.enrollmentId,
    classId: row.classId,
    sessionId: row.sessionId,
    reason: row.reason,
    isOverride: row.isOverride,
    createdById: row.createdById,
    createdAt: row.createdAt,
    revokedById: row.revokedById,
    revokedAt: row.revokedAt,
    revocationReason: row.revocationReason,
    consumed,
    lockedByInvoice,
    student: row.enrollment.student,
    session: {
      id: row.session.id,
      startsAt: row.session.startsAt,
      endsAt: row.session.endsAt,
      status: row.session.status,
    },
  };
}

function freeTrialIncludeForEnrollment(enrollmentId?: string) {
  return {
    enrollment: {
      select: {
        student: {
          select: { id: true, studentCode: true, fullName: true },
        },
      },
    },
    session: {
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
        attendance: {
          where: enrollmentId ? { enrollmentId } : undefined,
          select: { status: true, enrollmentId: true },
        },
      },
    },
    snapshots: {
      select: {
        invoiceItem: {
          select: {
            invoice: { select: { status: true } },
          },
        },
      },
    },
  };
}

export async function listClassFreeTrials(
  classId: string,
  user: AuthUser,
  filters: { enrollmentId?: string; status?: FreeTrialStatusFilter },
): Promise<FreeTrialDto[]> {
  return inClass(classId, user, false, async (tx, scopedClassId) => {
    const rows = await tx.freeTrial.findMany({
      where: {
        classId: scopedClassId,
        ...(filters.enrollmentId ? { enrollmentId: filters.enrollmentId } : {}),
        ...(filters.status === "ACTIVE"
          ? { revokedAt: null }
          : filters.status === "REVOKED"
            ? { revokedAt: { not: null } }
            : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        enrollment: {
          select: {
            student: {
              select: { id: true, studentCode: true, fullName: true },
            },
          },
        },
        session: {
          select: {
            id: true,
            startsAt: true,
            endsAt: true,
            status: true,
            attendance: {
              select: { status: true, enrollmentId: true },
            },
          },
        },
        snapshots: {
          select: {
            invoiceItem: {
              select: {
                invoice: { select: { status: true } },
              },
            },
          },
        },
      },
    });

    return rows.map((row) =>
      mapFreeTrialRow({
        ...row,
        session: {
          ...row.session,
          attendance: row.session.attendance.filter(
            (a) => a.enrollmentId === row.enrollmentId,
          ),
        },
      }),
    );
  });
}

export async function listEnrollmentFreeTrials(
  enrollmentId: string,
  user: AuthUser,
): Promise<{
  enrollmentId: string;
  classId: string;
  summary: {
    activeCount: number;
    consumedCount: number;
    defaultLimit: number;
    limitReached: boolean;
  };
  freeTrials: FreeTrialDto[];
}> {
  if (user.role === "TEACHER" && !user.teacherId) {
    throw new HttpError(403, "Teacher profile required");
  }

  return getPrisma().$transaction(
    async (tx) => {
      const enrollment = await tx.enrollment.findUnique({
        where: { id: enrollmentId },
        select: {
          id: true,
          classId: true,
          class: {
            select: { teacherId: true, archivedAt: true },
          },
        },
      });

      if (
        !enrollment ||
        enrollment.class.archivedAt !== null ||
        (user.role === "TEACHER" &&
          enrollment.class.teacherId !== user.teacherId)
      ) {
        throw new HttpError(404, "Enrollment not found");
      }

      const rows = await tx.freeTrial.findMany({
        where: { enrollmentId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: freeTrialIncludeForEnrollment(enrollmentId),
      });

      const freeTrials = rows.map((row) =>
        mapFreeTrialRow({
          ...row,
          session: {
            ...row.session,
            attendance: row.session.attendance.filter(
              (a) => a.enrollmentId === enrollmentId,
            ),
          },
        }),
      );

      const activeCount = freeTrials.filter((t) => t.revokedAt === null).length;
      const consumedSessionIds = new Set(
        freeTrials.filter((t) => t.consumed).map((t) => t.sessionId),
      );
      const effectiveUsedIds = new Set(
        freeTrials
          .filter((t) => t.revokedAt === null || t.consumed)
          .map((t) => t.sessionId),
      );

      return {
        enrollmentId: enrollment.id,
        classId: enrollment.classId,
        summary: {
          activeCount,
          consumedCount: consumedSessionIds.size,
          defaultLimit: DEFAULT_FREE_TRIAL_LIMIT,
          limitReached: effectiveUsedIds.size >= DEFAULT_FREE_TRIAL_LIMIT,
        },
        freeTrials,
      };
    },
    { isolationLevel: "ReadCommitted", timeout: 15_000 },
  );
}

// Publish a row version to invalidate a finalization snapshot that waited for this lock.
async function markEnrollmentTrialChange(
  tx: Prisma.TransactionClient,
  enrollmentId: string,
) {
  await tx.$executeRaw`
    UPDATE "Enrollment" SET "status" = "status" WHERE "id" = ${enrollmentId}
  `;
}

export async function designateFreeTrial(input: {
  enrollmentId: string;
  sessionId: string;
  reason: string;
  isOverride: boolean;
  actorId: string;
}): Promise<FreeTrialDto> {
  const { enrollmentId, sessionId, reason, isOverride, actorId } = input;

  return getPrisma().$transaction(
    async (tx) => {
      // Lock the enrollment row to serialize all free trial allocations/revocations
      // for the same student + class pair.
      const [lockedEnrollment] = await tx.$queryRaw<
        Array<{
          id: string;
          studentId: string;
          classId: string;
          status: "ACTIVE" | "DROPPED";
        }>
      >`
        SELECT "id", "studentId", "classId", "status"
        FROM "Enrollment"
        WHERE "id" = ${enrollmentId}
        FOR UPDATE
      `;

      if (!lockedEnrollment) {
        throw new HttpError(404, "Enrollment not found");
      }

      const [student, targetClass] = await Promise.all([
        tx.student.findUnique({
          where: { id: lockedEnrollment.studentId },
          select: {
            id: true,
            studentCode: true,
            fullName: true,
            archivedAt: true,
          },
        }),
        tx.class.findUnique({
          where: { id: lockedEnrollment.classId },
          select: { id: true, archivedAt: true },
        }),
      ]);

      if (!targetClass || targetClass.archivedAt !== null) {
        throw new HttpError(409, "Archived classes cannot be updated");
      }
      if (!student || student.archivedAt !== null) {
        throw new HttpError(409, "Archived students cannot be updated");
      }

      const [lockedSession] = await tx.$queryRaw<
        Array<{
          id: string;
          classId: string;
          startsAt: Date;
          endsAt: Date;
          status: "SCHEDULED" | "COMPLETED" | "CANCELLED";
        }>
      >`
        SELECT "id", "classId", "startsAt", "endsAt", "status"
        FROM "ClassSession"
        WHERE "id" = ${sessionId}
        FOR SHARE
      `;

      if (
        !lockedSession ||
        lockedSession.classId !== lockedEnrollment.classId
      ) {
        throw new HttpError(404, "Session not found in this class");
      }
      if (lockedSession.status === "CANCELLED") {
        throw new HttpError(
          409,
          "Cannot designate a free trial for a cancelled session",
        );
      }

      // Check that the session falls within a valid enrollment period.
      const matchingPeriod = await tx.enrollmentPeriod.findFirst({
        where: {
          enrollmentId,
          startedAt: { lte: lockedSession.startsAt },
          OR: [{ endedAt: null }, { endedAt: { gt: lockedSession.startsAt } }],
        },
        select: { id: true },
      });

      if (!matchingPeriod) {
        throw new HttpError(
          409,
          "Session is outside the student's enrollment period",
        );
      }

      // Check existing attendance for this session.
      const attendance = await tx.attendance.findUnique({
        where: {
          enrollmentId_sessionId: { enrollmentId, sessionId },
        },
        select: { status: true },
      });

      if (attendance?.status === "ABSENT" && !isOverride) {
        throw new HttpError(
          409,
          "Cannot designate a free trial for an ABSENT attendance without override",
        );
      }

      // Reject if an active free trial already exists for this enrollment + session.
      const existingActive = await tx.freeTrial.findFirst({
        where: { enrollmentId, sessionId, revokedAt: null },
        select: { id: true },
      });
      if (existingActive) {
        throw new HttpError(
          409,
          "An active free trial already exists for this enrollment and session",
        );
      }

      // Reject if this session is already locked in a FINALIZED invoice.
      const finalizedSnapshot = await tx.invoiceSessionSnapshot.findFirst({
        where: {
          enrollmentId,
          sessionId,
          invoiceItem: {
            invoice: { status: "FINALIZED" },
          },
        },
        select: { id: true },
      });
      if (finalizedSnapshot) {
        throw new HttpError(
          409,
          "This session is already included in a finalized invoice",
        );
      }

      // Enforce default limit (1 per student per class) unless ADMIN sets isOverride.
      // Count distinct sessions that either have an active free trial or were consumed
      // in a finalized or voided invoice (never double-counting replacement invoices).
      const priorTrials = await tx.freeTrial.findMany({
        where: { enrollmentId },
        select: {
          id: true,
          sessionId: true,
          revokedAt: true,
          snapshots: {
            select: {
              invoiceItem: {
                select: { invoice: { select: { status: true } } },
              },
            },
          },
        },
      });

      const usedSessionIds = new Set<string>();
      for (const trial of priorTrials) {
        const inHistoricalInvoice = trial.snapshots.some(
          (s) => s.invoiceItem.invoice.status !== "DRAFT",
        );
        if (trial.revokedAt === null || inHistoricalInvoice) {
          usedSessionIds.add(trial.sessionId);
        }
      }

      if (usedSessionIds.size >= DEFAULT_FREE_TRIAL_LIMIT && !isOverride) {
        throw new HttpError(
          409,
          "Default free trial limit (1 per student per class) has been reached. Override is required.",
        );
      }

      await markEnrollmentTrialChange(tx, enrollmentId);
      const created = await tx.freeTrial.create({
        data: {
          enrollmentId,
          classId: lockedEnrollment.classId,
          sessionId,
          reason,
          isOverride,
          createdById: actorId,
        },
        include: freeTrialIncludeForEnrollment(enrollmentId),
      });

      return mapFreeTrialRow({
        ...created,
        session: {
          ...created.session,
          attendance: created.session.attendance.filter(
            (a) => a.enrollmentId === enrollmentId,
          ),
        },
      });
    },
    { isolationLevel: "ReadCommitted", timeout: 15_000 },
  );
}

export async function revokeFreeTrial(input: {
  freeTrialId: string;
  revocationReason: string;
  actorId: string;
}): Promise<FreeTrialDto> {
  const { freeTrialId, revocationReason, actorId } = input;

  return getPrisma().$transaction(
    async (tx) => {
      const target = await tx.freeTrial.findUnique({
        where: { id: freeTrialId },
        select: { id: true, enrollmentId: true },
      });
      if (!target) {
        throw new HttpError(404, "Free trial not found");
      }

      // Lock enrollment row to serialize with designation and consumption checks.
      await tx.$queryRaw`
        SELECT "id" FROM "Enrollment"
        WHERE "id" = ${target.enrollmentId}
        FOR UPDATE
      `;

      const existing = await tx.freeTrial.findUnique({
        where: { id: freeTrialId },
        include: freeTrialIncludeForEnrollment(target.enrollmentId),
      });
      if (!existing) {
        throw new HttpError(404, "Free trial not found");
      }
      if (existing.revokedAt !== null) {
        throw new HttpError(409, "Free trial has already been revoked");
      }

      const lockedByFinalizedInvoice = existing.snapshots.some(
        (s) => s.invoiceItem.invoice.status === "FINALIZED",
      );
      if (lockedByFinalizedInvoice) {
        throw new HttpError(
          409,
          "Cannot revoke a free trial that is part of a finalized invoice",
        );
      }

      const now = new Date();
      const revokedAt =
        now.getTime() < existing.createdAt.getTime() ? existing.createdAt : now;

      await markEnrollmentTrialChange(tx, target.enrollmentId);
      const updated = await tx.freeTrial.update({
        where: { id: freeTrialId },
        data: {
          revokedAt,
          revokedById: actorId,
          revocationReason,
        },
        include: freeTrialIncludeForEnrollment(target.enrollmentId),
      });

      return mapFreeTrialRow({
        ...updated,
        session: {
          ...updated.session,
          attendance: updated.session.attendance.filter(
            (a) => a.enrollmentId === target.enrollmentId,
          ),
        },
      });
    },
    { isolationLevel: "ReadCommitted", timeout: 15_000 },
  );
}

export async function hasActiveNonOverrideFreeTrial(
  tx: Prisma.TransactionClient,
  enrollmentId: string,
  sessionId: string,
): Promise<boolean> {
  const delegate = (tx as Partial<Prisma.TransactionClient>).freeTrial;
  if (!delegate || typeof delegate.findFirst !== "function") {
    return false;
  }
  const active = await delegate.findFirst({
    where: {
      enrollmentId,
      sessionId,
      revokedAt: null,
      isOverride: false,
    },
    select: { id: true },
  });
  return active !== null;
}

export async function countFreeTrialsForSession(
  tx: Prisma.TransactionClient,
  sessionId: string,
  activeOnly: boolean,
): Promise<number> {
  const delegate = (tx as Partial<Prisma.TransactionClient>).freeTrial;
  if (!delegate || typeof delegate.count !== "function") {
    return 0;
  }
  return delegate.count({
    where: {
      sessionId,
      ...(activeOnly ? { revokedAt: null } : {}),
    },
  });
}
