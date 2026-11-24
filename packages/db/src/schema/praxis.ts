import { boolean, index, integer, pgEnum, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./identity.js";

export const praxisOrientationEnum = pgEnum("praxis_orientation", ["white", "black"]);

export const praxisAssignments = pgTable(
  "praxis_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    coachUserId: uuid("coach_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    studentUserId: uuid("student_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    timeLimitSeconds: integer("time_limit_seconds").notNull().default(60),
    orientation: praxisOrientationEnum("orientation").notNull().default("white"),
    piecesVisible: boolean("pieces_visible").notNull().default(true),
    helperMarkers: boolean("helper_markers").notNull().default(true),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("praxis_assignments_student_idx").on(table.studentUserId),
    index("praxis_assignments_coach_idx").on(table.coachUserId),
  ],
);

export const praxisAttempts = pgTable(
  "praxis_attempts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    assignmentId: uuid("assignment_id").references(() => praxisAssignments.id, {
      onDelete: "set null",
    }),
    score: integer("score").notNull(),
    mistakes: integer("mistakes").notNull(),
    timeLimitSeconds: integer("time_limit_seconds").notNull(),
    orientation: praxisOrientationEnum("orientation").notNull(),
    piecesVisible: boolean("pieces_visible").notNull(),
    helperMarkers: boolean("helper_markers").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("praxis_attempts_user_created_idx").on(table.userId, table.createdAt),
    index("praxis_attempts_assignment_idx").on(table.assignmentId),
  ],
);
