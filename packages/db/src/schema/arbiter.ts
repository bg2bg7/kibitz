import {
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { programs, users } from "./identity.js";

export const playerGroupEnum = pgEnum("player_group", ["PAWNS", "KNIGHTS", "BISHOPS", "ROOKS"]);

/**
 * A chess club with exactly one head coach (`coach_user_id` is NOT NULL).
 * Assistants are recorded in `club_assistants` and are read-only per club.
 */
export const clubs = pgTable(
  "clubs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    programId: uuid("program_id").references(() => programs.id, { onDelete: "set null" }),
    coachUserId: uuid("coach_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("clubs_coach_user_id_idx").on(table.coachUserId),
    index("clubs_program_id_idx").on(table.programId),
  ],
);

export const clubAssistants = pgTable(
  "club_assistants",
  {
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.clubId, table.userId] })],
);

export const clubPlayers = pgTable(
  "club_players",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull(),
    kibitzId: text("kibitz_id").notNull().default(""),
    rating: integer("rating"),
    group: playerGroupEnum("player_group").notNull().default("PAWNS"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("club_players_club_id_idx").on(table.clubId)],
);

export const ratingSourceEnum = pgEnum("rating_source", ["hall", "free_play"]);

/**
 * One rated game. Rows keep the names and both before/after ratings they were computed
 * with so the history stays accurate after a roster row is renamed or deleted.
 */
export const ratingGames = pgTable(
  "rating_games",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    clubId: uuid("club_id")
      .notNull()
      .references(() => clubs.id, { onDelete: "cascade" }),
    source: ratingSourceEnum("source").notNull(),
    sourceRef: text("source_ref"),
    sequence: integer("sequence").notNull(),
    whitePlayerId: uuid("white_player_id").references(() => clubPlayers.id, {
      onDelete: "set null",
    }),
    blackPlayerId: uuid("black_player_id").references(() => clubPlayers.id, {
      onDelete: "set null",
    }),
    whiteName: text("white_name").notNull(),
    blackName: text("black_name").notNull(),
    whiteRatingBefore: integer("white_rating_before").notNull(),
    blackRatingBefore: integer("black_rating_before").notNull(),
    whiteRatingAfter: integer("white_rating_after").notNull(),
    blackRatingAfter: integer("black_rating_after").notNull(),
    result: text("result").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("rating_games_club_created_idx").on(table.clubId, table.createdAt),
    uniqueIndex("rating_games_club_source_ref_idx").on(
      table.clubId,
      table.source,
      table.sourceRef,
    ),
  ],
);
