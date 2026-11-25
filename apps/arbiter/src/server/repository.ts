import { randomUUID } from "node:crypto";
import type { UserRole } from "@suite/auth-core";
import {
  and,
  asc,
  clubAssistants,
  clubPlayers,
  clubs,
  desc,
  eq,
  inArray,
  or,
  ratingGames,
  sql,
  tournamentGames,
  tournaments,
  users,
  type SuiteDatabase,
} from "@suite/db";
import type { Assistant, Club, Player, PlayerGroup } from "../shared/arbiter.js";
import {
  computeRatingBatch,
  normalizeKibitzId,
  type HallTournamentRecord,
  type RatingGameRecord,
  type RatingGameResult,
  type RatingSource,
  type RatedPlayer,
} from "../shared/ratings.js";

export interface UserRecord {
  id: string;
  handle: string;
  role: UserRole;
  tokenVersion: number;
}

/** A club without the per-viewer `access` field, which the HTTP layer attaches. */
export type ClubData = Omit<Club, "access">;

export type AddAssistantResult = "added" | "already_assistant" | "head_coach" | "club_not_found";

export interface CreateClubInput {
  name: string;
  coachUserId: string;
  createdByUserId: string;
  programId?: string | null;
}

export interface UpdateClubInput {
  clubId: string;
  name?: string;
  coachUserId?: string;
}

export interface CreatePlayerInput {
  clubId: string;
  fullName: string;
  kibitzId: string;
  rating: number | null;
  group: PlayerGroup;
}

export interface UpdatePlayerInput extends CreatePlayerInput {
  playerId: string;
}

export interface RatingGameDraft {
  whitePlayerId: string;
  blackPlayerId: string;
  result: RatingGameResult;
  sourceRef?: string | null;
}

export interface RateGamesInput {
  clubId: string;
  source: RatingSource;
  initialRating: number;
  kFactor: number;
  games: readonly RatingGameDraft[];
}

export type RateGamesResult =
  | { ok: true; games: RatingGameRecord[]; players: RatedPlayer[]; skipped: number }
  | { ok: false; error: "club_not_found" }
  | { ok: false; error: "unknown_players"; playerIds: string[] }
  | { ok: false; error: "duplicate_source_refs"; sourceRefs: string[] };

export interface ArbiterRepository {
  readonly storageKind: "postgres" | "memory";
  findUserById(userId: string): Promise<UserRecord | null>;
  findUserByHandle(handle: string): Promise<UserRecord | null>;
  listAllClubs(): Promise<ClubData[]>;
  listClubsForUser(userId: string): Promise<ClubData[]>;
  getClub(clubId: string): Promise<ClubData | null>;
  createClub(input: CreateClubInput): Promise<ClubData>;
  updateClub(input: UpdateClubInput): Promise<ClubData | null>;
  deleteClub(clubId: string): Promise<boolean>;
  addAssistant(clubId: string, userId: string): Promise<AddAssistantResult>;
  removeAssistant(clubId: string, userId: string): Promise<"removed" | "not_found">;
  createPlayer(input: CreatePlayerInput): Promise<Player>;
  updatePlayer(input: UpdatePlayerInput): Promise<Player | null>;
  deletePlayer(clubId: string, playerId: string): Promise<boolean>;
  listRatingGames(clubId: string): Promise<RatingGameRecord[]>;
  getHallTournamentForClub(
    clubId: string,
    tournamentId: string,
    isAdmin?: boolean,
  ): Promise<HallTournamentRecord | null>;
  listHallTournamentsForClub(clubId: string, isAdmin?: boolean): Promise<HallTournamentRecord[]>;
  rateGames(input: RateGamesInput): Promise<RateGamesResult>;
}

function toPlayer(row: {
  id: string;
  clubId: string;
  fullName: string;
  kibitzId: string;
  rating: number | null;
  group: PlayerGroup;
}): Player {
  return {
    id: row.id,
    clubId: row.clubId,
    fullName: row.fullName,
    kibitzId: row.kibitzId,
    rating: row.rating,
    group: row.group,
  };
}

/** Drops null refs, then reports every source ref that appears more than once. */
function duplicateSourceRefs(games: readonly RatingGameDraft[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const game of games) {
    const ref = game.sourceRef ?? null;
    if (ref === null) continue;
    if (seen.has(ref)) duplicates.add(ref);
    seen.add(ref);
  }
  return [...duplicates].sort();
}

function toRatingGame(row: {
  id: string;
  clubId: string;
  source: RatingSource;
  sourceRef: string | null;
  sequence: number;
  whitePlayerId: string | null;
  blackPlayerId: string | null;
  whiteName: string;
  blackName: string;
  whiteRatingBefore: number;
  blackRatingBefore: number;
  whiteRatingAfter: number;
  blackRatingAfter: number;
  result: string;
  createdAt: Date;
}): RatingGameRecord {
  return {
    id: row.id,
    clubId: row.clubId,
    source: row.source,
    sourceRef: row.sourceRef,
    sequence: row.sequence,
    whitePlayerId: row.whitePlayerId,
    blackPlayerId: row.blackPlayerId,
    whiteName: row.whiteName,
    blackName: row.blackName,
    whiteRatingBefore: row.whiteRatingBefore,
    blackRatingBefore: row.blackRatingBefore,
    whiteRatingAfter: row.whiteRatingAfter,
    blackRatingAfter: row.blackRatingAfter,
    // Only validated results are ever written, so the stored text narrows safely.
    result: row.result as RatingGameResult,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PostgresArbiterRepository implements ArbiterRepository {
  readonly storageKind = "postgres" as const;

  constructor(private readonly db: SuiteDatabase) {}

  async findUserById(userId: string): Promise<UserRecord | null> {
    const rows = await this.db
      .select({
        id: users.id,
        handle: users.handle,
        role: users.role,
        tokenVersion: users.tokenVersion,
      })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return rows[0] ?? null;
  }

  async findUserByHandle(handle: string): Promise<UserRecord | null> {
    const normalized = handle.trim().toLowerCase();
    if (!normalized) return null;
    const rows = await this.db
      .select({
        id: users.id,
        handle: users.handle,
        role: users.role,
        tokenVersion: users.tokenVersion,
      })
      .from(users)
      .where(sql`lower(${users.handle}) = ${normalized}`)
      .limit(1);
    return rows[0] ?? null;
  }

  async getClub(clubId: string): Promise<ClubData | null> {
    const rows = await this.db
      .select({
        id: clubs.id,
        name: clubs.name,
        coachUserId: clubs.coachUserId,
        coachHandle: users.handle,
        createdAt: clubs.createdAt,
        updatedAt: clubs.updatedAt,
      })
      .from(clubs)
      .innerJoin(users, eq(clubs.coachUserId, users.id))
      .where(eq(clubs.id, clubId))
      .limit(1);

    const club = rows[0];
    if (!club) return null;

    const assistants = await this.db
      .select({ userId: clubAssistants.userId, handle: users.handle })
      .from(clubAssistants)
      .innerJoin(users, eq(clubAssistants.userId, users.id))
      .where(eq(clubAssistants.clubId, clubId))
      .orderBy(asc(users.handle));

    const players = await this.db
      .select({
        id: clubPlayers.id,
        clubId: clubPlayers.clubId,
        fullName: clubPlayers.fullName,
        kibitzId: clubPlayers.kibitzId,
        rating: clubPlayers.rating,
        group: clubPlayers.group,
      })
      .from(clubPlayers)
      .where(eq(clubPlayers.clubId, clubId))
      .orderBy(asc(clubPlayers.fullName));

    return {
      id: club.id,
      name: club.name,
      coachUserId: club.coachUserId,
      coachHandle: club.coachHandle,
      assistants: assistants.map((assistant) => ({
        userId: assistant.userId,
        handle: assistant.handle,
      })),
      players: players.map(toPlayer),
      createdAt: club.createdAt.toISOString(),
      updatedAt: club.updatedAt.toISOString(),
    };
  }

  async listAllClubs(): Promise<ClubData[]> {
    const rows = await this.db.select({ id: clubs.id }).from(clubs).orderBy(asc(clubs.name));
    return this.loadClubs(rows.map((row) => row.id));
  }

  async listClubsForUser(userId: string): Promise<ClubData[]> {
    const assisted = await this.db
      .select({ clubId: clubAssistants.clubId })
      .from(clubAssistants)
      .where(eq(clubAssistants.userId, userId));

    const assistedIds = assisted.map((row) => row.clubId);
    const accessFilter =
      assistedIds.length > 0
        ? or(eq(clubs.coachUserId, userId), inArray(clubs.id, assistedIds))
        : eq(clubs.coachUserId, userId);

    const rows = await this.db
      .select({ id: clubs.id })
      .from(clubs)
      .where(accessFilter)
      .orderBy(asc(clubs.name));
    return this.loadClubs(rows.map((row) => row.id));
  }

  private async loadClubs(clubIds: string[]): Promise<ClubData[]> {
    const loaded = await Promise.all(clubIds.map((clubId) => this.getClub(clubId)));
    return loaded.filter((club): club is ClubData => club !== null);
  }

  async createClub(input: CreateClubInput): Promise<ClubData> {
    const inserted = await this.db
      .insert(clubs)
      .values({
        name: input.name,
        coachUserId: input.coachUserId,
        createdByUserId: input.createdByUserId,
      })
      .returning({ id: clubs.id });

    const clubId = inserted[0]?.id;
    if (!clubId) throw new Error("Failed to insert club.");
    const club = await this.getClub(clubId);
    if (!club) throw new Error(`Inserted club ${clubId} could not be read back.`);
    return club;
  }

  async updateClub(input: UpdateClubInput): Promise<ClubData | null> {
    const updated = await this.db.transaction(async (tx) => {
      const patch: { name?: string; coachUserId?: string; updatedAt: Date } = {
        updatedAt: new Date(),
      };
      if (input.name !== undefined) patch.name = input.name;
      if (input.coachUserId !== undefined) patch.coachUserId = input.coachUserId;

      const rows = await tx
        .update(clubs)
        .set(patch)
        .where(eq(clubs.id, input.clubId))
        .returning({ id: clubs.id });
      if (rows.length === 0) return false;

      if (input.coachUserId !== undefined) {
        // The head coach can never also be an assistant for the same club.
        await tx
          .delete(clubAssistants)
          .where(
            and(
              eq(clubAssistants.clubId, input.clubId),
              eq(clubAssistants.userId, input.coachUserId),
            ),
          );
      }
      return true;
    });

    return updated ? this.getClub(input.clubId) : null;
  }

  async deleteClub(clubId: string): Promise<boolean> {
    const rows = await this.db
      .delete(clubs)
      .where(eq(clubs.id, clubId))
      .returning({ id: clubs.id });
    return rows.length > 0;
  }

  async addAssistant(clubId: string, userId: string): Promise<AddAssistantResult> {
    return this.db.transaction(async (tx) => {
      const rows = await tx
        .select({ coachUserId: clubs.coachUserId })
        .from(clubs)
        .where(eq(clubs.id, clubId))
        .limit(1);
      const club = rows[0];
      if (!club) return "club_not_found" as const;
      if (club.coachUserId === userId) return "head_coach" as const;

      const inserted = await tx
        .insert(clubAssistants)
        .values({ clubId, userId })
        .onConflictDoNothing()
        .returning({ userId: clubAssistants.userId });
      return inserted.length > 0 ? ("added" as const) : ("already_assistant" as const);
    });
  }

  async removeAssistant(clubId: string, userId: string): Promise<"removed" | "not_found"> {
    const rows = await this.db
      .delete(clubAssistants)
      .where(and(eq(clubAssistants.clubId, clubId), eq(clubAssistants.userId, userId)))
      .returning({ userId: clubAssistants.userId });
    return rows.length > 0 ? "removed" : "not_found";
  }

  async createPlayer(input: CreatePlayerInput): Promise<Player> {
    const rows = await this.db
      .insert(clubPlayers)
      .values({
        clubId: input.clubId,
        fullName: input.fullName,
        kibitzId: input.kibitzId,
        rating: input.rating,
        group: input.group,
      })
      .returning({
        id: clubPlayers.id,
        clubId: clubPlayers.clubId,
        fullName: clubPlayers.fullName,
        kibitzId: clubPlayers.kibitzId,
        rating: clubPlayers.rating,
        group: clubPlayers.group,
      });
    const row = rows[0];
    if (!row) throw new Error("Failed to insert club player.");
    return toPlayer(row);
  }

  async updatePlayer(input: UpdatePlayerInput): Promise<Player | null> {
    const rows = await this.db
      .update(clubPlayers)
      .set({
        fullName: input.fullName,
        kibitzId: input.kibitzId,
        rating: input.rating,
        group: input.group,
        updatedAt: new Date(),
      })
      .where(and(eq(clubPlayers.id, input.playerId), eq(clubPlayers.clubId, input.clubId)))
      .returning({
        id: clubPlayers.id,
        clubId: clubPlayers.clubId,
        fullName: clubPlayers.fullName,
        kibitzId: clubPlayers.kibitzId,
        rating: clubPlayers.rating,
        group: clubPlayers.group,
      });
    const row = rows[0];
    return row ? toPlayer(row) : null;
  }

  async deletePlayer(clubId: string, playerId: string): Promise<boolean> {
    const rows = await this.db
      .delete(clubPlayers)
      .where(and(eq(clubPlayers.id, playerId), eq(clubPlayers.clubId, clubId)))
      .returning({ id: clubPlayers.id });
    return rows.length > 0;
  }

  async listRatingGames(clubId: string): Promise<RatingGameRecord[]> {
    const rows = await this.db
      .select()
      .from(ratingGames)
      .where(eq(ratingGames.clubId, clubId))
      .orderBy(desc(ratingGames.createdAt), asc(ratingGames.sequence));
    return rows.map(toRatingGame);
  }

  async getHallTournamentForClub(
    clubId: string,
    tournamentId: string,
    isAdmin = false,
  ): Promise<HallTournamentRecord | null> {
    const [clubRow] = await this.db
      .select({ coachUserId: clubs.coachUserId, programId: clubs.programId })
      .from(clubs)
      .where(eq(clubs.id, clubId))
      .limit(1);
    if (!clubRow) return null;

    const scopeClause = isAdmin
      ? eq(tournaments.id, tournamentId)
      : clubRow.programId !== null
        ? and(
            eq(tournaments.id, tournamentId),
            or(
              eq(tournaments.organizerUserId, clubRow.coachUserId),
              eq(tournaments.programId, clubRow.programId),
            ),
          )
        : and(
            eq(tournaments.id, tournamentId),
            eq(tournaments.organizerUserId, clubRow.coachUserId),
          );

    const tournamentRows = await this.db
      .select({ id: tournaments.id, title: tournaments.title, status: tournaments.status })
      .from(tournaments)
      .where(scopeClause)
      .limit(1);
    const tournament = tournamentRows[0];
    if (!tournament) return null;

    const gameRows = await this.db
      .select({
        id: tournamentGames.id,
        round: tournamentGames.round,
        whiteUserId: tournamentGames.whiteUserId,
        blackUserId: tournamentGames.blackUserId,
        result: tournamentGames.result,
      })
      .from(tournamentGames)
      .where(eq(tournamentGames.tournamentId, tournamentId))
      .orderBy(
        asc(tournamentGames.round),
        asc(tournamentGames.startedAt),
        asc(tournamentGames.id),
      );

    const handles = await this.handlesById(
      gameRows.flatMap((row) =>
        [row.whiteUserId, row.blackUserId].filter((id): id is string => id !== null),
      ),
    );

    return {
      id: tournament.id,
      title: tournament.title,
      status: tournament.status,
      games: gameRows.map((row) => ({
        id: row.id,
        round: row.round,
        whiteHandle: row.whiteUserId ? (handles.get(row.whiteUserId) ?? null) : null,
        blackHandle: row.blackUserId ? (handles.get(row.blackUserId) ?? null) : null,
        result: row.result,
      })),
    };
  }

  async listHallTournamentsForClub(
    clubId: string,
    isAdmin = false,
  ): Promise<HallTournamentRecord[]> {
    const [clubRow] = await this.db
      .select({ coachUserId: clubs.coachUserId, programId: clubs.programId })
      .from(clubs)
      .where(eq(clubs.id, clubId))
      .limit(1);
    if (!clubRow) return [];

    const rosterRows = await this.db
      .select({ kibitzId: clubPlayers.kibitzId })
      .from(clubPlayers)
      .where(eq(clubPlayers.clubId, clubId));
    const wanted = new Set(
      rosterRows.map((row) => normalizeKibitzId(row.kibitzId)).filter((id) => id !== ""),
    );
    if (wanted.size === 0) return [];

    const scopeClause = isAdmin
      ? eq(tournaments.status, "finished")
      : clubRow.programId !== null
        ? and(
            eq(tournaments.status, "finished"),
            or(
              eq(tournaments.organizerUserId, clubRow.coachUserId),
              eq(tournaments.programId, clubRow.programId),
            ),
          )
        : and(
            eq(tournaments.status, "finished"),
            eq(tournaments.organizerUserId, clubRow.coachUserId),
          );

    const tournamentRows = await this.db
      .select({ id: tournaments.id, title: tournaments.title, status: tournaments.status })
      .from(tournaments)
      .where(scopeClause)
      .orderBy(desc(tournaments.createdAt))
      .limit(100);
    if (tournamentRows.length === 0) return [];

    const tournamentIds = tournamentRows.map((row) => row.id);
    const allGameRows = await this.db
      .select({
        id: tournamentGames.id,
        tournamentId: tournamentGames.tournamentId,
        round: tournamentGames.round,
        whiteUserId: tournamentGames.whiteUserId,
        blackUserId: tournamentGames.blackUserId,
        result: tournamentGames.result,
      })
      .from(tournamentGames)
      .where(inArray(tournamentGames.tournamentId, tournamentIds))
      .orderBy(
        asc(tournamentGames.round),
        asc(tournamentGames.startedAt),
        asc(tournamentGames.id),
      );

    const handles = await this.handlesById(
      allGameRows.flatMap((row) =>
        [row.whiteUserId, row.blackUserId].filter((id): id is string => id !== null),
      ),
    );

    const gamesByTournament = new Map<string, HallTournamentRecord["games"]>();
    for (const row of allGameRows) {
      const list = gamesByTournament.get(row.tournamentId) ?? [];
      list.push({
        id: row.id,
        round: row.round,
        whiteHandle: row.whiteUserId ? (handles.get(row.whiteUserId) ?? null) : null,
        blackHandle: row.blackUserId ? (handles.get(row.blackUserId) ?? null) : null,
        result: row.result,
      });
      gamesByTournament.set(row.tournamentId, list);
    }

    const loaded: HallTournamentRecord[] = tournamentRows.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      games: gamesByTournament.get(t.id) ?? [],
    }));

    return loaded.filter((tournament) =>
      tournament.games.some(
        (game) =>
          (game.whiteHandle !== null && wanted.has(normalizeKibitzId(game.whiteHandle))) ||
          (game.blackHandle !== null && wanted.has(normalizeKibitzId(game.blackHandle))),
      ),
    );
  }

  async rateGames(input: RateGamesInput): Promise<RateGamesResult> {
    if (input.games.length === 0) {
      return { ok: true, games: [], players: [], skipped: 0 };
    }

    const duplicateRefs = duplicateSourceRefs(input.games);
    if (duplicateRefs.length > 0) {
      return { ok: false, error: "duplicate_source_refs", sourceRefs: duplicateRefs };
    }

    const playerIds = [
      ...new Set(input.games.flatMap((game) => [game.whitePlayerId, game.blackPlayerId])),
    ].sort();
    const sourceRefs = input.games
      .map((game) => game.sourceRef ?? null)
      .filter((ref): ref is string => ref !== null);

    return this.db.transaction(async (tx): Promise<RateGamesResult> => {
      // Locking the roster rows keeps concurrent batches from rating the same players twice.
      const lockedRows = await tx
        .select({
          id: clubPlayers.id,
          fullName: clubPlayers.fullName,
          rating: clubPlayers.rating,
        })
        .from(clubPlayers)
        .where(and(eq(clubPlayers.clubId, input.clubId), inArray(clubPlayers.id, playerIds)))
        .for("update");

      const locked = new Set(lockedRows.map((row) => row.id));
      const missing = playerIds.filter((id) => !locked.has(id));
      if (missing.length > 0) return { ok: false, error: "unknown_players", playerIds: missing };

      let pending = input.games;
      let skipped = 0;
      if (sourceRefs.length > 0) {
        const ratedRows = await tx
          .select({ sourceRef: ratingGames.sourceRef })
          .from(ratingGames)
          .where(
            and(
              eq(ratingGames.clubId, input.clubId),
              eq(ratingGames.source, input.source),
              inArray(ratingGames.sourceRef, sourceRefs),
            ),
          );
        const rated = new Set(
          ratedRows.map((row) => row.sourceRef).filter((ref): ref is string => ref !== null),
        );
        pending = input.games.filter((game) => game.sourceRef == null || !rated.has(game.sourceRef));
        skipped = input.games.length - pending.length;
      }
      if (pending.length === 0) return { ok: true, games: [], players: [], skipped };

      const computation = computeRatingBatch(
        lockedRows,
        pending.map((game) => ({
          whitePlayerId: game.whitePlayerId,
          blackPlayerId: game.blackPlayerId,
          result: game.result,
        })),
        { initialRating: input.initialRating, kFactor: input.kFactor },
      );

      const now = new Date();
      const inserted = await tx
        .insert(ratingGames)
        .values(
          computation.games.map((game, index) => ({
            clubId: input.clubId,
            source: input.source,
            sourceRef: pending[index]?.sourceRef ?? null,
            sequence: game.sequence,
            whitePlayerId: game.whitePlayerId,
            blackPlayerId: game.blackPlayerId,
            whiteName: game.whiteName,
            blackName: game.blackName,
            whiteRatingBefore: game.whiteRatingBefore,
            blackRatingBefore: game.blackRatingBefore,
            whiteRatingAfter: game.whiteRatingAfter,
            blackRatingAfter: game.blackRatingAfter,
            result: game.result,
          })),
        )
        .returning();

      for (const player of computation.players) {
        await tx
          .update(clubPlayers)
          .set({ rating: player.ratingAfter, updatedAt: now })
          .where(eq(clubPlayers.id, player.playerId));
      }

      return {
        ok: true,
        games: inserted.map(toRatingGame),
        players: computation.players,
        skipped,
      };
    });
  }

  private async handlesById(ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return new Map();
    const rows = await this.db
      .select({ id: users.id, handle: users.handle })
      .from(users)
      .where(inArray(users.id, unique));
    return new Map(rows.map((row) => [row.id, row.handle]));
  }
}

interface MemoryClub {
  id: string;
  name: string;
  programId: string | null;
  coachUserId: string;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

interface MemoryHallTournament extends HallTournamentRecord {
  organizerUserId: string | null;
  programId: string | null;
}

interface MemoryPlayer extends Player {
  createdAt: string;
  updatedAt: string;
}

interface MemoryAssistant {
  clubId: string;
  userId: string;
}

export class InMemoryArbiterRepository implements ArbiterRepository {
  readonly storageKind = "memory" as const;
  private readonly users = new Map<string, UserRecord>();
  private readonly clubRows = new Map<string, MemoryClub>();
  private readonly assistantRows = new Map<string, MemoryAssistant>();
  private readonly playerRows = new Map<string, MemoryPlayer>();
  private readonly ratingRows = new Map<string, RatingGameRecord>();
  private readonly hallTournaments = new Map<string, MemoryHallTournament>();

  seedUser(input: {
    id?: string;
    handle: string;
    role: UserRole;
    tokenVersion?: number;
  }): UserRecord {
    const record: UserRecord = {
      id: input.id ?? randomUUID(),
      handle: input.handle,
      role: input.role,
      tokenVersion: input.tokenVersion ?? 0,
    };
    this.users.set(record.id, record);
    return record;
  }

  /** Seeds a Hall tournament so server tests can exercise the import adapter. */
  seedHallTournament(input: {
    title: string;
    status?: "scheduled" | "active" | "finished";
    organizerUserId?: string | null;
    programId?: string | null;
    games: Array<{
      id?: string;
      round?: number;
      whiteHandle: string | null;
      blackHandle: string | null;
      result: string;
    }>;
  }): HallTournamentRecord {
    const tournament: MemoryHallTournament = {
      id: randomUUID(),
      title: input.title,
      status: input.status ?? "finished",
      organizerUserId: input.organizerUserId ?? null,
      programId: input.programId ?? null,
      games: input.games.map((game) => ({
        id: game.id ?? randomUUID(),
        round: game.round ?? 1,
        whiteHandle: game.whiteHandle,
        blackHandle: game.blackHandle,
        result: game.result,
      })),
    };
    this.hallTournaments.set(tournament.id, tournament);
    return {
      id: tournament.id,
      title: tournament.title,
      status: tournament.status,
      games: tournament.games,
    };
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    return this.users.get(userId) ?? null;
  }

  async findUserByHandle(handle: string): Promise<UserRecord | null> {
    const normalized = handle.trim().toLowerCase();
    if (!normalized) return null;
    for (const user of this.users.values()) {
      if (user.handle.toLowerCase() === normalized) return user;
    }
    return null;
  }

  async getClub(clubId: string): Promise<ClubData | null> {
    const club = this.clubRows.get(clubId);
    if (!club) return null;
    const coach = this.users.get(club.coachUserId);
    if (!coach) return null;

    const assistants: Assistant[] = [...this.assistantRows.values()]
      .filter((row) => row.clubId === clubId)
      .map((row) => ({ userId: row.userId, handle: this.users.get(row.userId)?.handle ?? "" }))
      .sort((left, right) => left.handle.localeCompare(right.handle));

    const players = [...this.playerRows.values()]
      .filter((row) => row.clubId === clubId)
      .map(toPlayer)
      .sort((left, right) => left.fullName.localeCompare(right.fullName));

    return {
      id: club.id,
      name: club.name,
      coachUserId: club.coachUserId,
      coachHandle: coach.handle,
      assistants,
      players,
      createdAt: club.createdAt,
      updatedAt: club.updatedAt,
    };
  }

  async listAllClubs(): Promise<ClubData[]> {
    const ids = [...this.clubRows.values()]
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((club) => club.id);
    return this.loadClubs(ids);
  }

  async listClubsForUser(userId: string): Promise<ClubData[]> {
    const assistedIds = new Set(
      [...this.assistantRows.values()]
        .filter((row) => row.userId === userId)
        .map((row) => row.clubId),
    );
    const ids = [...this.clubRows.values()]
      .filter((club) => club.coachUserId === userId || assistedIds.has(club.id))
      .sort((left, right) => left.name.localeCompare(right.name))
      .map((club) => club.id);
    return this.loadClubs(ids);
  }

  private async loadClubs(clubIds: string[]): Promise<ClubData[]> {
    const loaded = await Promise.all(clubIds.map((clubId) => this.getClub(clubId)));
    return loaded.filter((club): club is ClubData => club !== null);
  }

  async createClub(input: CreateClubInput): Promise<ClubData> {
    const now = new Date().toISOString();
    const club: MemoryClub = {
      id: randomUUID(),
      name: input.name,
      programId: input.programId ?? null,
      coachUserId: input.coachUserId,
      createdByUserId: input.createdByUserId,
      createdAt: now,
      updatedAt: now,
    };
    this.clubRows.set(club.id, club);
    const created = await this.getClub(club.id);
    if (!created) throw new Error("Failed to create club.");
    return created;
  }

  async updateClub(input: UpdateClubInput): Promise<ClubData | null> {
    const club = this.clubRows.get(input.clubId);
    if (!club) return null;

    if (input.name !== undefined) club.name = input.name;
    if (input.coachUserId !== undefined) {
      club.coachUserId = input.coachUserId;
      this.assistantRows.delete(this.assistantKey(input.clubId, input.coachUserId));
    }
    club.updatedAt = new Date().toISOString();
    return this.getClub(club.id);
  }

  async deleteClub(clubId: string): Promise<boolean> {
    if (!this.clubRows.delete(clubId)) return false;
    for (const [key, row] of this.assistantRows) {
      if (row.clubId === clubId) this.assistantRows.delete(key);
    }
    for (const [key, row] of this.playerRows) {
      if (row.clubId === clubId) this.playerRows.delete(key);
    }
    for (const [key, row] of this.ratingRows) {
      if (row.clubId === clubId) this.ratingRows.delete(key);
    }
    return true;
  }

  async addAssistant(clubId: string, userId: string): Promise<AddAssistantResult> {
    const club = this.clubRows.get(clubId);
    if (!club) return "club_not_found";
    if (club.coachUserId === userId) return "head_coach";
    const key = this.assistantKey(clubId, userId);
    if (this.assistantRows.has(key)) return "already_assistant";
    this.assistantRows.set(key, { clubId, userId });
    return "added";
  }

  async removeAssistant(clubId: string, userId: string): Promise<"removed" | "not_found"> {
    return this.assistantRows.delete(this.assistantKey(clubId, userId)) ? "removed" : "not_found";
  }

  async createPlayer(input: CreatePlayerInput): Promise<Player> {
    const now = new Date().toISOString();
    const player: MemoryPlayer = {
      id: randomUUID(),
      clubId: input.clubId,
      fullName: input.fullName,
      kibitzId: input.kibitzId,
      rating: input.rating,
      group: input.group,
      createdAt: now,
      updatedAt: now,
    };
    this.playerRows.set(player.id, player);
    return toPlayer(player);
  }

  async updatePlayer(input: UpdatePlayerInput): Promise<Player | null> {
    const player = this.playerRows.get(input.playerId);
    if (!player || player.clubId !== input.clubId) return null;
    player.fullName = input.fullName;
    player.kibitzId = input.kibitzId;
    player.rating = input.rating;
    player.group = input.group;
    player.updatedAt = new Date().toISOString();
    return toPlayer(player);
  }

  async deletePlayer(clubId: string, playerId: string): Promise<boolean> {
    const player = this.playerRows.get(playerId);
    if (!player || player.clubId !== clubId) return false;
    this.playerRows.delete(playerId);
    for (const [key, row] of this.ratingRows) {
      this.ratingRows.set(key, {
        ...row,
        whitePlayerId: row.whitePlayerId === playerId ? null : row.whitePlayerId,
        blackPlayerId: row.blackPlayerId === playerId ? null : row.blackPlayerId,
      });
    }
    return true;
  }

  async listRatingGames(clubId: string): Promise<RatingGameRecord[]> {
    return [...this.ratingRows.values()]
      .filter((row) => row.clubId === clubId)
      .sort(
        (left, right) =>
          right.createdAt.localeCompare(left.createdAt) || left.sequence - right.sequence,
      );
  }

  private isTournamentInClubScope(
    club: MemoryClub,
    tournament: MemoryHallTournament,
    isAdmin: boolean,
  ): boolean {
    if (isAdmin) return true;
    if (tournament.organizerUserId === club.coachUserId) return true;
    if (club.programId !== null && tournament.programId === club.programId) return true;
    return false;
  }

  async getHallTournamentForClub(
    clubId: string,
    tournamentId: string,
    isAdmin = false,
  ): Promise<HallTournamentRecord | null> {
    const club = this.clubRows.get(clubId);
    if (!club) return null;
    const tournament = this.hallTournaments.get(tournamentId);
    if (!tournament) return null;
    if (!this.isTournamentInClubScope(club, tournament, isAdmin)) return null;
    return {
      id: tournament.id,
      title: tournament.title,
      status: tournament.status,
      games: tournament.games,
    };
  }

  async listHallTournamentsForClub(
    clubId: string,
    isAdmin = false,
  ): Promise<HallTournamentRecord[]> {
    const club = this.clubRows.get(clubId);
    if (!club) return [];
    const wanted = new Set(
      [...this.playerRows.values()]
        .filter((row) => row.clubId === clubId)
        .map((row) => normalizeKibitzId(row.kibitzId))
        .filter((id) => id !== ""),
    );
    if (wanted.size === 0) return [];

    return [...this.hallTournaments.values()]
      .filter(
        (tournament) =>
          tournament.status === "finished" &&
          this.isTournamentInClubScope(club, tournament, isAdmin) &&
          tournament.games.some(
            (game) =>
              (game.whiteHandle !== null && wanted.has(normalizeKibitzId(game.whiteHandle))) ||
              (game.blackHandle !== null && wanted.has(normalizeKibitzId(game.blackHandle))),
          ),
      )
      .map((tournament) => ({
        id: tournament.id,
        title: tournament.title,
        status: tournament.status,
        games: tournament.games,
      }));
  }

  async rateGames(input: RateGamesInput): Promise<RateGamesResult> {
    if (input.games.length === 0) {
      return { ok: true, games: [], players: [], skipped: 0 };
    }

    const duplicateRefs = duplicateSourceRefs(input.games);
    if (duplicateRefs.length > 0) {
      return { ok: false, error: "duplicate_source_refs", sourceRefs: duplicateRefs };
    }

    const playerIds = [
      ...new Set(input.games.flatMap((game) => [game.whitePlayerId, game.blackPlayerId])),
    ].sort();
    const missing = playerIds.filter((id) => {
      const row = this.playerRows.get(id);
      return !row || row.clubId !== input.clubId;
    });
    if (missing.length > 0) return { ok: false, error: "unknown_players", playerIds: missing };

    const lockedRows = playerIds.map((id) => this.playerRows.get(id) as MemoryPlayer);
    const ratedRefs = new Set(
      [...this.ratingRows.values()]
        .filter((row) => row.clubId === input.clubId && row.source === input.source)
        .map((row) => row.sourceRef)
        .filter((ref): ref is string => ref !== null),
    );
    const pending = input.games.filter(
      (game) => game.sourceRef == null || !ratedRefs.has(game.sourceRef),
    );
    const skipped = input.games.length - pending.length;
    if (pending.length === 0) return { ok: true, games: [], players: [], skipped };

    const computation = computeRatingBatch(
      lockedRows,
      pending.map((game) => ({
        whitePlayerId: game.whitePlayerId,
        blackPlayerId: game.blackPlayerId,
        result: game.result,
      })),
      { initialRating: input.initialRating, kFactor: input.kFactor },
    );

    const now = new Date().toISOString();
    const created = computation.games.map((game, index): RatingGameRecord => {
      const record: RatingGameRecord = {
        id: randomUUID(),
        clubId: input.clubId,
        source: input.source,
        sourceRef: pending[index]?.sourceRef ?? null,
        sequence: game.sequence,
        whitePlayerId: game.whitePlayerId,
        blackPlayerId: game.blackPlayerId,
        whiteName: game.whiteName,
        blackName: game.blackName,
        whiteRatingBefore: game.whiteRatingBefore,
        blackRatingBefore: game.blackRatingBefore,
        whiteRatingAfter: game.whiteRatingAfter,
        blackRatingAfter: game.blackRatingAfter,
        result: game.result,
        createdAt: now,
      };
      return record;
    });
    for (const record of created) this.ratingRows.set(record.id, record);
    for (const player of computation.players) {
      const row = this.playerRows.get(player.playerId);
      if (!row) continue;
      row.rating = player.ratingAfter;
      row.updatedAt = now;
    }

    return { ok: true, games: created, players: computation.players, skipped };
  }

  private assistantKey(clubId: string, userId: string): string {
    return `${clubId}:${userId}`;
  }
}
