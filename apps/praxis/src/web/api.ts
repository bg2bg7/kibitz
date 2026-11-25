import { resolveApiUrl, type KibitzUserRole } from "@suite/ui";

const VITE_ENV = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env;

export interface PraxisConfigInput {
  timeLimitSeconds: number;
  orientation: "white" | "black";
  piecesVisible: boolean;
  helperMarkers: boolean;
}

export interface AssignedDrill extends PraxisConfigInput {
  id: string;
  coachHandle: string;
  coachActive?: boolean;
  completedAt: string | null;
  bestScore: number | null;
  createdAt: string;
}

export interface CoachDrill extends PraxisConfigInput {
  id: string;
  studentHandle: string;
  completedAt: string | null;
  bestScore: number | null;
  createdAt: string;
}

export interface PraxisAttempt extends PraxisConfigInput {
  id: string;
  assignmentId: string | null;
  score: number;
  mistakes: number;
  createdAt: string;
}

export interface AssignmentsResponse {
  viewer: { sub: string; handle: string; role: KibitzUserRole };
  assignedToMe: AssignedDrill[];
  assignedByMe: CoachDrill[];
}

export function getPraxisApiBaseUrl(): string {
  return resolveApiUrl("praxis", { env: VITE_ENV });
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getPraxisApiBaseUrl()}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(init?.method === "POST" ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) {
    throw new Error(body?.error ?? `HTTP ${res.status}`);
  }
  return body as T;
}

export function fetchAssignments(): Promise<AssignmentsResponse> {
  return requestJson<AssignmentsResponse>("/api/assignments");
}

export function fetchLinkedStudents(): Promise<{ items: Array<{ id: string; handle: string }> }> {
  return requestJson<{ items: Array<{ id: string; handle: string }> }>("/api/students");
}

export function createAssignment(
  input: { studentUserId: string } & PraxisConfigInput,
): Promise<{ assignment: CoachDrill }> {
  return requestJson<{ assignment: CoachDrill }>("/api/assignments", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function saveAttempt(
  input: { assignmentId: string | null; score: number; mistakes: number } & PraxisConfigInput,
): Promise<{ attempt: PraxisAttempt }> {
  return requestJson<{ attempt: PraxisAttempt }>("/api/attempts", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function fetchAttempts(): Promise<{ items: PraxisAttempt[] }> {
  return requestJson<{ items: PraxisAttempt[] }>("/api/attempts");
}
