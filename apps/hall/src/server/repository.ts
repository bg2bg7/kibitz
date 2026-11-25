import { randomUUID } from "node:crypto";
import type { UserRole } from "@suite/auth-core";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  or,
  tournamentGames,
  tournaments,
  users,
  type SuiteDatabase,
} from "@suite/db";

export interface HallUser {
  id: string;
  handle: string;
  role: UserRole;
  tokenVersion: number;
}

export type HallTournamentStatus = "scheduled" | "active" | "finished";

export interface HallGame {
  id: string;
  tournamentId: string;
  round: number;
  whiteUserId: string | null;
  blackUserId: string | null;
  result: string;
  tournamentStatus: HallTournamentStatus;
}

export interface HallGameSummary {
  gameId: string;
  tournamentId: string;
  tournamentTitle: string;
  round: number;
  whiteHandle: string | null;
  blackHandle: string | null;
  result: string;
  status: HallTournamentStatus;
}

export interface HallRepository {
  readonly storageKind: "postgres" | "memory";
  findUserById(userId: string): Promise<HallUser | null>;
  getGameForPlayer(gameId: string, userId: string): Promise<HallGame | null>;
  listGamesForUser(userId: string): Promise<HallGameSummary[]>;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class PostgresHallRepository implements HallRepository {
  readonly storageKind = "postgres" as const;

  constructor(private readonly db: SuiteDatabase) {}

  async findUserById(userId: string): Promise<HallUser | null> {
    if (!UUID_REGEX.test(userId)) {
      return null;
    }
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

  async getGameForPlayer(gameId: string, userId: string): Promise<HallGame | null> {
    if (!UUID_REGEX.test(gameId) || !UUID_REGEX.test(userId)) {
      return null;
    }
    const [row] = await this.db
      .select({
        id: tournamentGames.id,
        tournamentId: tournamentGames.tournamentId,
        round: tournamentGames.round,
        whiteUserId: tournamentGames.whiteUserId,
        blackUserId: tournamentGames.blackUserId,
        result: tournamentGames.result,
        tournamentStatus: tournaments.status,
      })
      .from(tournamentGames)
      .innerJoin(tournaments, eq(tournamentGames.tournamentId, tournaments.id))
      .where(
        and(
          eq(tournamentGames.id, gameId),
          or(
            eq(tournamentGames.whiteUserId, userId),
            eq(tournamentGames.blackUserId, userId),
          ),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listGamesForUser(userId: string): Promise<HallGameSummary[]> {
    const rows = await this.db
      .select({
        gameId: tournamentGames.id,
        tournamentId: tournamentGames.tournamentId,
        tournamentTitle: tournaments.title,
        round: tournamentGames.round,
        whiteUserId: tournamentGames.whiteUserId,
        blackUserId: tournamentGames.blackUserId,
        result: tournamentGames.result,
        status: tournaments.status,
      })
      .from(tournamentGames)
      .innerJoin(tournaments, eq(tournamentGames.tournamentId, tournaments.id))
      .where(
        or(
          eq(tournamentGames.whiteUserId, userId),
          eq(tournamentGames.blackUserId, userId),
        ),
      )
      .orderBy(asc(tournamentGames.round), desc(tournaments.createdAt));

    const handles = await this.handlesById(
      rows.flatMap((row) =>
        [row.whiteUserId, row.blackUserId].filter((id): id is string => id !== null),
      ),
    );

    return rows.map((row) => ({
      gameId: row.gameId,
      tournamentId: row.tournamentId,
      tournamentTitle: row.tournamentTitle,
      round: row.round,
      whiteHandle: row.whiteUserId ? (handles.get(row.whiteUserId) ?? null) : null,
      blackHandle: row.blackUserId ? (handles.get(row.blackUserId) ?? null) : null,
      result: row.result,
      status: row.status,
    }));
  }

  private async handlesById(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) {
      return new Map();
    }
    const rows = await this.db
      .select({ id: users.id, handle: users.handle })
      .from(users)
      .where(inArray(users.id, unique));
    return new Map(rows.map((row) => [row.id, row.handle]));
  }
}

interface MemoryGame {
  id: string;
  tournamentId: string;
  tournamentTitle: string;
  round: number;
  whiteUserId: string | null;
  blackUserId: string | null;
  result: string;
  tournamentStatus: HallTournamentStatus;
}

export class InMemoryHallRepository implements HallRepository {
  readonly storageKind = "memory" as const;
  private readonly users = new Map<string, HallUser>();
  private readonly games = new Map<string, MemoryGame>();

  seedUser(input: {
    id?: string;
    handle: string;
    role: UserRole;
    tokenVersion?: number;
  }): HallUser {
    const user: HallUser = {
      id: input.id ?? randomUUID(),
      handle: input.handle,
      role: input.role,
      tokenVersion: input.tokenVersion ?? 0,
    };
    this.users.set(user.id, user);
    return user;
  }

  seedGame(input: {
    id: string;
    tournamentId: string;
    tournamentTitle?: string;
    round: number;
    whiteUserId: string | null;
    blackUserId: string | null;
    result?: string;
    tournamentStatus: HallTournamentStatus;
  }): void {
    this.games.set(input.id, {
      id: input.id,
      tournamentId: input.tournamentId,
      tournamentTitle: input.tournamentTitle ?? input.tournamentId,
      round: input.round,
      whiteUserId: input.whiteUserId,
      blackUserId: input.blackUserId,
      result: input.result ?? "*",
      tournamentStatus: input.tournamentStatus,
    });
  }

  async findUserById(userId: string): Promise<HallUser | null> {
    return this.users.get(userId) ?? null;
  }

  async getGameForPlayer(gameId: string, userId: string): Promise<HallGame | null> {
    const game = this.games.get(gameId);
    if (!game) return null;
    if (game.whiteUserId !== userId && game.blackUserId !== userId) return null;
    return {
      id: game.id,
      tournamentId: game.tournamentId,
      round: game.round,
      whiteUserId: game.whiteUserId,
      blackUserId: game.blackUserId,
      result: game.result,
      tournamentStatus: game.tournamentStatus,
    };
  }

  async listGamesForUser(userId: string): Promise<HallGameSummary[]> {
    return [...this.games.values()]
      .filter((game) => game.whiteUserId === userId || game.blackUserId === userId)
      .sort((a, b) => a.round - b.round || a.id.localeCompare(b.id))
      .map((game) => ({
        gameId: game.id,
        tournamentId: game.tournamentId,
        tournamentTitle: game.tournamentTitle,
        round: game.round,
        whiteHandle: game.whiteUserId
          ? (this.users.get(game.whiteUserId)?.handle ?? null)
          : null,
        blackHandle: game.blackUserId
          ? (this.users.get(game.blackUserId)?.handle ?? null)
          : null,
        result: game.result,
        status: game.tournamentStatus,
      }));
  }
}
