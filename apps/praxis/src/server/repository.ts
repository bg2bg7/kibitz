import { randomUUID } from "node:crypto";
import {
  and,
  coachStudentLinks,
  desc,
  eq,
  inArray,
  isNull,
  praxisAssignments,
  praxisAttempts,
  sql,
  users,
} from "@suite/db";
import type { SuiteDatabase } from "@suite/db";
import type { UserRole } from "@suite/auth-core";

export type PraxisOrientation = "white" | "black";

export interface PraxisConfig {
  timeLimitSeconds: number;
  orientation: PraxisOrientation;
  piecesVisible: boolean;
  helperMarkers: boolean;
}

export interface PraxisUser {
  id: string;
  handle: string;
  role: UserRole;
  tokenVersion: number;
}

export interface LinkedStudent {
  id: string;
  handle: string;
}

export interface AttemptRecord extends PraxisConfig {
  id: string;
  userId: string;
  assignmentId: string | null;
  score: number;
  mistakes: number;
  createdAt: string;
}

export interface StudentAssignmentRecord extends PraxisConfig {
  id: string;
  coachUserId: string;
  studentUserId: string;
  coachHandle: string;
  coachActive: boolean;
  completedAt: string | null;
  bestScore: number | null;
  createdAt: string;
}

export interface CoachAssignmentRecord extends PraxisConfig {
  id: string;
  coachUserId: string;
  studentUserId: string;
  studentHandle: string;
  completedAt: string | null;
  bestScore: number | null;
  createdAt: string;
}

export interface PraxisRepository {
  readonly storageKind: "postgres" | "memory";
  findUserById(userId: string): Promise<PraxisUser | null>;
  listLinkedStudents(coachUserId: string): Promise<LinkedStudent[]>;
  findLinkedStudent(coachUserId: string, studentUserId: string): Promise<LinkedStudent | null>;
  createAssignment(input: {
    coachUserId: string;
    coachHandle: string;
    studentUserId: string;
    studentHandle: string;
    config: PraxisConfig;
  }): Promise<CoachAssignmentRecord>;
  listAssignmentsForStudent(studentUserId: string): Promise<StudentAssignmentRecord[]>;
  listAssignmentsForCoach(coachUserId: string): Promise<CoachAssignmentRecord[]>;
  findAssignmentForStudent(
    assignmentId: string,
    studentUserId: string,
  ): Promise<StudentAssignmentRecord | null>;
  recordAttempt(input: {
    userId: string;
    assignmentId: string | null;
    score: number;
    mistakes: number;
    config: PraxisConfig;
  }): Promise<AttemptRecord>;
  listAttemptsForUser(userId: string, limit: number): Promise<AttemptRecord[]>;
}

function toIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function byNewestFirst(left: { createdAt: string }, right: { createdAt: string }): number {
  return right.createdAt.localeCompare(left.createdAt);
}

function byHandle(left: LinkedStudent, right: LinkedStudent): number {
  return left.handle.toLowerCase().localeCompare(right.handle.toLowerCase());
}

export class InMemoryPraxisRepository implements PraxisRepository {
  readonly storageKind = "memory" as const;
  private readonly users = new Map<string, PraxisUser>();
  private readonly links = new Set<string>();
  private readonly assignments = new Map<string, CoachAssignmentRecord>();
  private readonly coachHandles = new Map<string, string>();
  private readonly attempts: AttemptRecord[] = [];

  seedUser(input: {
    id?: string;
    handle: string;
    role: UserRole;
    tokenVersion?: number;
  }): PraxisUser {
    const id = input.id ?? randomUUID();
    const user: PraxisUser = {
      id,
      handle: input.handle,
      role: input.role,
      tokenVersion: input.tokenVersion ?? 0,
    };
    this.users.set(id, user);
    return user;
  }

  linkStudent(coachUserId: string, studentUserId: string): void {
    this.links.add(`${coachUserId}:${studentUserId}`);
  }

  async findUserById(userId: string): Promise<PraxisUser | null> {
    return this.users.get(userId) ?? null;
  }

  async listLinkedStudents(coachUserId: string): Promise<LinkedStudent[]> {
    return [...this.links]
      .map((key) => key.split(":"))
      .filter(([coachId]) => coachId === coachUserId)
      .map(([, studentId]) => this.users.get(studentId as string))
      .filter((user): user is PraxisUser => user !== undefined)
      .map((user) => ({ id: user.id, handle: user.handle }))
      .sort(byHandle);
  }

  async findLinkedStudent(
    coachUserId: string,
    studentUserId: string,
  ): Promise<LinkedStudent | null> {
    if (!this.links.has(`${coachUserId}:${studentUserId}`)) {
      return null;
    }
    const user = this.users.get(studentUserId);
    return user ? { id: user.id, handle: user.handle } : null;
  }

  async createAssignment(input: {
    coachUserId: string;
    coachHandle: string;
    studentUserId: string;
    studentHandle: string;
    config: PraxisConfig;
  }): Promise<CoachAssignmentRecord> {
    const record: CoachAssignmentRecord = {
      id: randomUUID(),
      coachUserId: input.coachUserId,
      studentUserId: input.studentUserId,
      studentHandle: input.studentHandle,
      ...input.config,
      completedAt: null,
      bestScore: null,
      createdAt: new Date().toISOString(),
    };
    this.assignments.set(record.id, record);
    this.coachHandles.set(record.id, input.coachHandle);
    return record;
  }

  async listAssignmentsForStudent(studentUserId: string): Promise<StudentAssignmentRecord[]> {
    return [...this.assignments.values()]
      .filter((assignment) => assignment.studentUserId === studentUserId)
      .map((assignment) => {
        const user = this.users.get(assignment.coachUserId);
        return {
          id: assignment.id,
          coachUserId: assignment.coachUserId,
          studentUserId: assignment.studentUserId,
          coachHandle: this.coachHandles.get(assignment.id) ?? user?.handle ?? "",
          coachActive: this.links.has(`${assignment.coachUserId}:${assignment.studentUserId}`),
          timeLimitSeconds: assignment.timeLimitSeconds,
          orientation: assignment.orientation,
          piecesVisible: assignment.piecesVisible,
          helperMarkers: assignment.helperMarkers,
          completedAt: assignment.completedAt,
          bestScore: this.bestScoreFor(assignment.id),
          createdAt: assignment.createdAt,
        };
      })
      .sort(byNewestFirst);
  }

  async listAssignmentsForCoach(coachUserId: string): Promise<CoachAssignmentRecord[]> {
    return [...this.assignments.values()]
      .filter((assignment) => assignment.coachUserId === coachUserId)
      .map((assignment) => ({
        ...assignment,
        bestScore: this.bestScoreFor(assignment.id),
      }))
      .sort(byNewestFirst);
  }

  async findAssignmentForStudent(
    assignmentId: string,
    studentUserId: string,
  ): Promise<StudentAssignmentRecord | null> {
    const assignment = this.assignments.get(assignmentId);
    if (!assignment || assignment.studentUserId !== studentUserId) {
      return null;
    }
    const coach = this.users.get(assignment.coachUserId);
    return {
      id: assignment.id,
      coachUserId: assignment.coachUserId,
      studentUserId: assignment.studentUserId,
      coachHandle: this.coachHandles.get(assignment.id) ?? coach?.handle ?? "",
      coachActive: this.links.has(`${assignment.coachUserId}:${assignment.studentUserId}`),
      timeLimitSeconds: assignment.timeLimitSeconds,
      orientation: assignment.orientation,
      piecesVisible: assignment.piecesVisible,
      helperMarkers: assignment.helperMarkers,
      completedAt: assignment.completedAt,
      bestScore: this.bestScoreFor(assignment.id),
      createdAt: assignment.createdAt,
    };
  }

  async recordAttempt(input: {
    userId: string;
    assignmentId: string | null;
    score: number;
    mistakes: number;
    config: PraxisConfig;
  }): Promise<AttemptRecord> {
    const record: AttemptRecord = {
      id: randomUUID(),
      userId: input.userId,
      assignmentId: input.assignmentId,
      score: input.score,
      mistakes: input.mistakes,
      ...input.config,
      createdAt: new Date().toISOString(),
    };
    this.attempts.push(record);

    if (input.assignmentId) {
      const assignment = this.assignments.get(input.assignmentId);
      if (assignment && assignment.completedAt === null) {
        assignment.completedAt = record.createdAt;
      }
    }

    return record;
  }

  async listAttemptsForUser(userId: string, limit: number): Promise<AttemptRecord[]> {
    return this.attempts
      .filter((attempt) => attempt.userId === userId)
      .sort(byNewestFirst)
      .slice(0, limit);
  }

  private bestScoreFor(assignmentId: string): number | null {
    let best: number | null = null;
    for (const attempt of this.attempts) {
      if (attempt.assignmentId === assignmentId && (best === null || attempt.score > best)) {
        best = attempt.score;
      }
    }
    return best;
  }
}

export class PostgresPraxisRepository implements PraxisRepository {
  readonly storageKind = "postgres" as const;

  constructor(private readonly db: SuiteDatabase) {}

  async findUserById(userId: string): Promise<PraxisUser | null> {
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

  async listLinkedStudents(coachUserId: string): Promise<LinkedStudent[]> {
    const rows = await this.db
      .select({ id: users.id, handle: users.handle })
      .from(coachStudentLinks)
      .innerJoin(users, eq(coachStudentLinks.studentUserId, users.id))
      .where(
        and(eq(coachStudentLinks.coachUserId, coachUserId), isNull(coachStudentLinks.revokedAt)),
      );
    return rows.map((row) => ({ id: row.id, handle: row.handle })).sort(byHandle);
  }

  async findLinkedStudent(
    coachUserId: string,
    studentUserId: string,
  ): Promise<LinkedStudent | null> {
    const [row] = await this.db
      .select({ id: users.id, handle: users.handle })
      .from(coachStudentLinks)
      .innerJoin(users, eq(coachStudentLinks.studentUserId, users.id))
      .where(
        and(
          eq(coachStudentLinks.coachUserId, coachUserId),
          eq(coachStudentLinks.studentUserId, studentUserId),
          isNull(coachStudentLinks.revokedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async createAssignment(input: {
    coachUserId: string;
    coachHandle: string;
    studentUserId: string;
    studentHandle: string;
    config: PraxisConfig;
  }): Promise<CoachAssignmentRecord> {
    const [row] = await this.db
      .insert(praxisAssignments)
      .values({
        coachUserId: input.coachUserId,
        studentUserId: input.studentUserId,
        ...input.config,
      })
      .returning();
    if (!row) {
      throw new Error("Failed to insert Praxis assignment.");
    }
    return {
      id: row.id,
      coachUserId: row.coachUserId,
      studentUserId: row.studentUserId,
      studentHandle: input.studentHandle,
      timeLimitSeconds: row.timeLimitSeconds,
      orientation: row.orientation,
      piecesVisible: row.piecesVisible,
      helperMarkers: row.helperMarkers,
      completedAt: toIso(row.completedAt),
      bestScore: null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listAssignmentsForStudent(studentUserId: string): Promise<StudentAssignmentRecord[]> {
    const [activeLinks, rows] = await Promise.all([
      this.db
        .select({ coachUserId: coachStudentLinks.coachUserId })
        .from(coachStudentLinks)
        .where(
          and(
            eq(coachStudentLinks.studentUserId, studentUserId),
            isNull(coachStudentLinks.revokedAt),
          ),
        ),
      this.db
        .select({
          id: praxisAssignments.id,
          coachUserId: praxisAssignments.coachUserId,
          studentUserId: praxisAssignments.studentUserId,
          timeLimitSeconds: praxisAssignments.timeLimitSeconds,
          orientation: praxisAssignments.orientation,
          piecesVisible: praxisAssignments.piecesVisible,
          helperMarkers: praxisAssignments.helperMarkers,
          completedAt: praxisAssignments.completedAt,
          createdAt: praxisAssignments.createdAt,
          coachHandle: users.handle,
        })
        .from(praxisAssignments)
        .innerJoin(users, eq(praxisAssignments.coachUserId, users.id))
        .where(eq(praxisAssignments.studentUserId, studentUserId))
        .orderBy(desc(praxisAssignments.createdAt)),
    ]);

    const activeCoachIds = new Set(activeLinks.map((link) => link.coachUserId));
    const bestScores = await this.bestScoresFor(rows.map((row) => row.id));
    return rows.map((row) => ({
      id: row.id,
      coachUserId: row.coachUserId,
      studentUserId: row.studentUserId,
      coachHandle: row.coachHandle,
      coachActive: activeCoachIds.has(row.coachUserId),
      timeLimitSeconds: row.timeLimitSeconds,
      orientation: row.orientation,
      piecesVisible: row.piecesVisible,
      helperMarkers: row.helperMarkers,
      completedAt: toIso(row.completedAt),
      bestScore: bestScores.get(row.id) ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async listAssignmentsForCoach(coachUserId: string): Promise<CoachAssignmentRecord[]> {
    const rows = await this.db
      .select({
        id: praxisAssignments.id,
        coachUserId: praxisAssignments.coachUserId,
        studentUserId: praxisAssignments.studentUserId,
        timeLimitSeconds: praxisAssignments.timeLimitSeconds,
        orientation: praxisAssignments.orientation,
        piecesVisible: praxisAssignments.piecesVisible,
        helperMarkers: praxisAssignments.helperMarkers,
        completedAt: praxisAssignments.completedAt,
        createdAt: praxisAssignments.createdAt,
        studentHandle: users.handle,
      })
      .from(praxisAssignments)
      .innerJoin(users, eq(praxisAssignments.studentUserId, users.id))
      .where(eq(praxisAssignments.coachUserId, coachUserId))
      .orderBy(desc(praxisAssignments.createdAt));

    const bestScores = await this.bestScoresFor(rows.map((row) => row.id));
    return rows.map((row) => ({
      id: row.id,
      coachUserId: row.coachUserId,
      studentUserId: row.studentUserId,
      studentHandle: row.studentHandle,
      timeLimitSeconds: row.timeLimitSeconds,
      orientation: row.orientation,
      piecesVisible: row.piecesVisible,
      helperMarkers: row.helperMarkers,
      completedAt: toIso(row.completedAt),
      bestScore: bestScores.get(row.id) ?? null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  async findAssignmentForStudent(
    assignmentId: string,
    studentUserId: string,
  ): Promise<StudentAssignmentRecord | null> {
    const [row] = await this.db
      .select({
        id: praxisAssignments.id,
        coachUserId: praxisAssignments.coachUserId,
        studentUserId: praxisAssignments.studentUserId,
        timeLimitSeconds: praxisAssignments.timeLimitSeconds,
        orientation: praxisAssignments.orientation,
        piecesVisible: praxisAssignments.piecesVisible,
        helperMarkers: praxisAssignments.helperMarkers,
        completedAt: praxisAssignments.completedAt,
        createdAt: praxisAssignments.createdAt,
        coachHandle: users.handle,
      })
      .from(praxisAssignments)
      .innerJoin(users, eq(praxisAssignments.coachUserId, users.id))
      .where(
        and(
          eq(praxisAssignments.id, assignmentId),
          eq(praxisAssignments.studentUserId, studentUserId),
        ),
      )
      .limit(1);
    if (!row) {
      return null;
    }

    const [bestScores, activeLink] = await Promise.all([
      this.bestScoresFor([row.id]),
      this.db
        .select({ coachUserId: coachStudentLinks.coachUserId })
        .from(coachStudentLinks)
        .where(
          and(
            eq(coachStudentLinks.coachUserId, row.coachUserId),
            eq(coachStudentLinks.studentUserId, studentUserId),
            isNull(coachStudentLinks.revokedAt),
          ),
        )
        .limit(1),
    ]);
    return {
      id: row.id,
      coachUserId: row.coachUserId,
      studentUserId: row.studentUserId,
      coachHandle: row.coachHandle,
      coachActive: activeLink.length > 0,
      timeLimitSeconds: row.timeLimitSeconds,
      orientation: row.orientation,
      piecesVisible: row.piecesVisible,
      helperMarkers: row.helperMarkers,
      completedAt: toIso(row.completedAt),
      bestScore: bestScores.get(row.id) ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async recordAttempt(input: {
    userId: string;
    assignmentId: string | null;
    score: number;
    mistakes: number;
    config: PraxisConfig;
  }): Promise<AttemptRecord> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(praxisAttempts)
        .values({
          userId: input.userId,
          assignmentId: input.assignmentId,
          score: input.score,
          mistakes: input.mistakes,
          ...input.config,
        })
        .returning();
      if (!row) {
        throw new Error("Failed to insert Praxis attempt.");
      }

      if (input.assignmentId) {
        await tx
          .update(praxisAssignments)
          .set({ completedAt: sql`COALESCE(${praxisAssignments.completedAt}, now())` })
          .where(eq(praxisAssignments.id, input.assignmentId));
      }

      return {
        id: row.id,
        userId: row.userId,
        assignmentId: row.assignmentId,
        score: row.score,
        mistakes: row.mistakes,
        timeLimitSeconds: row.timeLimitSeconds,
        orientation: row.orientation,
        piecesVisible: row.piecesVisible,
        helperMarkers: row.helperMarkers,
        createdAt: row.createdAt.toISOString(),
      };
    });
  }

  async listAttemptsForUser(userId: string, limit: number): Promise<AttemptRecord[]> {
    const rows = await this.db
      .select()
      .from(praxisAttempts)
      .where(eq(praxisAttempts.userId, userId))
      .orderBy(desc(praxisAttempts.createdAt))
      .limit(limit);
    return rows.map((row) => ({
      id: row.id,
      userId: row.userId,
      assignmentId: row.assignmentId,
      score: row.score,
      mistakes: row.mistakes,
      timeLimitSeconds: row.timeLimitSeconds,
      orientation: row.orientation,
      piecesVisible: row.piecesVisible,
      helperMarkers: row.helperMarkers,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  private async bestScoresFor(assignmentIds: string[]): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (assignmentIds.length === 0) {
      return result;
    }
    const rows = await this.db
      .select({
        assignmentId: praxisAttempts.assignmentId,
        bestScore: sql<number>`max(${praxisAttempts.score})`,
      })
      .from(praxisAttempts)
      .where(inArray(praxisAttempts.assignmentId, assignmentIds))
      .groupBy(praxisAttempts.assignmentId);

    for (const row of rows) {
      if (row.assignmentId !== null) {
        result.set(row.assignmentId, Number(row.bestScore));
      }
    }
    return result;
  }
}
