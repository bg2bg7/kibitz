import {
  resolveApiUrl,
  type CuratedStudentEmojiId,
  type KibitzUserRole,
} from "@suite/ui";

const VITE_ENV = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;

export interface AssignedWorkbook {
  assignmentId: string;
  studyId: string;
  title: string;
  description: string;
  coachHandle: string;
  coachActive?: boolean;
  materialAccessible?: boolean;
  dueAt: string | null;
  completedAt: string | null;
  studentEmoji: CuratedStudentEmojiId | null;
  createdAt: string;
}

export interface AssignmentsResponse {
  viewer: { sub: string; handle: string; role: KibitzUserRole };
  items: AssignedWorkbook[];
}

export function getSecondsApiBaseUrl(): string {
  return resolveApiUrl("seconds", { env: VITE_ENV });
}

export function buildScoresheetsPdfUrl(): string {
  return `${getSecondsApiBaseUrl()}/api/scoresheets.pdf`;
}

export async function fetchAssignedWorkbooks(): Promise<AssignmentsResponse> {
  const res = await fetch(`${getSecondsApiBaseUrl()}/api/assignments`, {
    method: "GET",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(body?.error ?? `Failed to load assigned workbooks (HTTP ${res.status}).`);
  }
  return (await res.json()) as AssignmentsResponse;
}
