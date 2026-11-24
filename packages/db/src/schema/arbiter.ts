import {
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./identity.js";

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
    coachUserId: uuid("coach_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("clubs_coach_user_id_idx").on(table.coachUserId)],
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
