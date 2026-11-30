import { apiClient } from "../../lib/api-client";

export type Assessment = {
  id: string;
  title: string;
  maxScore: string;
  weight: string | null;
};
export type GradeEdit = {
  enrollmentId: string;
  assessmentId: string;
  score: number;
};
type SavedGrade = Omit<GradeEdit, "score"> & { score: string };
export type Gradebook = {
  assessments: Assessment[];
  weightMode: "equal" | "weighted" | "incomplete";
  enrollments: {
    id: string;
    status: "ACTIVE" | "DROPPED";
    student: {
      fullName: string;
      studentCode: string;
      archivedAt: string | null;
    };
    grades: Omit<SavedGrade, "enrollmentId">[];
    average: string | null;
  }[];
};

function classPath(classId: string) {
  return `/classes/${encodeURIComponent(classId)}`;
}

export function getGradebook(token: string, classId: string) {
  return apiClient<Gradebook>(`${classPath(classId)}/gradebook`, { token });
}

export function saveGrades(token: string, classId: string, edits: GradeEdit[]) {
  return apiClient<SavedGrade[]>(`${classPath(classId)}/gradebook/grades`, {
    token,
    method: "PUT",
    body: JSON.stringify({ edits }),
  });
}

export function saveAssessment(
  token: string,
  classId: string,
  id: string | undefined,
  fields: { title?: string; maxScore?: number; weight?: number | null },
) {
  const path = `${classPath(classId)}/assessments`;
  return apiClient<Assessment>(
    id ? `${path}/${encodeURIComponent(id)}` : path,
    {
      token,
      method: id ? "PATCH" : "POST",
      body: JSON.stringify(fields),
    },
  );
}

export function deleteAssessment(token: string, classId: string, id: string) {
  return apiClient<null>(
    `${classPath(classId)}/assessments/${encodeURIComponent(id)}`,
    {
      token,
      method: "DELETE",
    },
  );
}
