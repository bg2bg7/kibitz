CREATE TYPE "public"."praxis_orientation" AS ENUM('white', 'black');--> statement-breakpoint
CREATE TABLE "praxis_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coach_user_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"time_limit_seconds" integer DEFAULT 60 NOT NULL,
	"orientation" "praxis_orientation" DEFAULT 'white' NOT NULL,
	"pieces_visible" boolean DEFAULT true NOT NULL,
	"helper_markers" boolean DEFAULT true NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "praxis_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"assignment_id" uuid,
	"score" integer NOT NULL,
	"mistakes" integer NOT NULL,
	"time_limit_seconds" integer NOT NULL,
	"orientation" "praxis_orientation" NOT NULL,
	"pieces_visible" boolean NOT NULL,
	"helper_markers" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "praxis_assignments" ADD CONSTRAINT "praxis_assignments_coach_user_id_users_id_fk" FOREIGN KEY ("coach_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "praxis_assignments" ADD CONSTRAINT "praxis_assignments_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "praxis_attempts" ADD CONSTRAINT "praxis_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "praxis_attempts" ADD CONSTRAINT "praxis_attempts_assignment_id_praxis_assignments_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."praxis_assignments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "praxis_assignments_student_idx" ON "praxis_assignments" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "praxis_assignments_coach_idx" ON "praxis_assignments" USING btree ("coach_user_id");--> statement-breakpoint
CREATE INDEX "praxis_attempts_user_created_idx" ON "praxis_attempts" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "praxis_attempts_assignment_idx" ON "praxis_attempts" USING btree ("assignment_id");