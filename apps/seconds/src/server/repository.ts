import { randomUUID } from "node:crypto";
import {
  assignments,
  desc,
  eq,
  studies,
  users,
} from "@suite/db";
import type { SuiteDatabase, studentEmojiEnum } from "@suite/db";

export type StudentEmoji = (typeof studentEmojiEnum.enumValues)[number];

export interface SecondsUser {
  id: string;
  handle: string;
  role: "admin" | "moderator" | "coach" | "student";
  tokenVersion: number;
}

/** A PGNA workbook assigned by a coach to a student, joined with study + coach data. */
export interface AssignmentRecord {
  assignmentId: string;
  studentUserId: string;
  studyId: string;
  title: string;
  description: string;
  coachHandle: string;
  dueAt: string | null;
  completedAt: string | null;
  studentEmoji: StudentEmoji | null;
  createdAt: string;
}

export interface AssignmentRepository {
  readonly storageKind: "postgres" | "memory";
  findUserById(userId: string): Promise<SecondsUser | null>;
  listAssignmentsForStudent(studentUserId: string): Promise<AssignmentRecord[]>;
}

function toIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function byNewestFirst(left: AssignmentRecord, right: AssignmentRecord): number {
  return right.createdAt.localeCompare(left.createdAt);
}

export class InMemoryAssignmentRepository implements AssignmentRepository {
  readonly storageKind = "memory" as const;
  private readonly records = new Map<string, AssignmentRecord>();
  private readonly users = new Map<string, SecondsUser>();

  seedUser(input: {
    id?: string;
    handle: string;
    role: SecondsUser["role"];
    tokenVersion?: number;
  }): SecondsUser {
    const id = input.id ?? randomUUID();
    const user: SecondsUser = {
      id,
      handle: input.handle,
      role: input.role,
      tokenVersion: input.tokenVersion ?? 0,
    };
    this.users.set(id, user);
    return user;
  }

  addAssignment(record: AssignmentRecord): void {
    this.records.set(record.assignmentId, record);
  }

  async findUserById(userId: string): Promise<SecondsUser | null> {
    return this.users.get(userId) ?? null;
  }

  async listAssignmentsForStudent(studentUserId: string): Promise<AssignmentRecord[]> {
    return [...this.records.values()]
      .filter((record) => record.studentUserId === studentUserId)
      .sort(byNewestFirst);
  }
}

export class PostgresAssignmentRepository implements AssignmentRepository {
  readonly storageKind = "postgres" as const;

  constructor(private readonly db: SuiteDatabase) {}

  async findUserById(userId: string): Promise<SecondsUser | null> {
    const [row] = await this.db
      .select({
        id: users.id,
        handle: users.handle,
        role: users.role,
        tokenVersion: users.tokenVersion,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row ?? null;
  }

  async listAssignmentsForStudent(studentUserId: string): Promise<AssignmentRecord[]> {
    const rows = await this.db
      .select({
        assignmentId: assignments.id,
        studentUserId: assignments.studentUserId,
        studyId: assignments.studyId,
        title: studies.title,
        description: studies.description,
        coachHandle: users.handle,
        dueAt: assignments.dueAt,
        completedAt: assignments.completedAt,
        studentEmoji: assignments.studentEmoji,
        createdAt: assignments.createdAt,
      })
      .from(assignments)
      .innerJoin(studies, eq(assignments.studyId, studies.id))
      .innerJoin(users, eq(assignments.coachUserId, users.id))
      .where(eq(assignments.studentUserId, studentUserId))
      .orderBy(desc(assignments.createdAt));

    return rows.map((row) => ({
      assignmentId: row.assignmentId,
      studentUserId: row.studentUserId,
      studyId: row.studyId,
      title: row.title,
      description: row.description,
      coachHandle: row.coachHandle,
      dueAt: toIso(row.dueAt),
      completedAt: toIso(row.completedAt),
      studentEmoji: row.studentEmoji,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
