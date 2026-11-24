import { randomUUID } from "node:crypto";
import type { UserRole } from "@suite/auth-core";
import {
  and,
  asc,
  clubAssistants,
  clubPlayers,
  clubs,
  eq,
  inArray,
  or,
  sql,
  users,
  type SuiteDatabase,
} from "@suite/db";
import type { Assistant, Club, Player, PlayerGroup } from "../shared/arbiter.js";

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
}

interface MemoryClub {
  id: string;
  name: string;
  coachUserId: string;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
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
    return true;
  }

  private assistantKey(clubId: string, userId: string): string {
    return `${clubId}:${userId}`;
  }
}
