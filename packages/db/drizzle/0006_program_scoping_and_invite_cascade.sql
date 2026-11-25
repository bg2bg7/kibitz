ALTER TABLE "invites" DROP CONSTRAINT "invites_program_id_programs_id_fk";
--> statement-breakpoint
ALTER TABLE "tournaments" ADD COLUMN "program_id" uuid;--> statement-breakpoint
ALTER TABLE "clubs" ADD COLUMN "program_id" uuid;--> statement-breakpoint
ALTER TABLE "invites" ADD CONSTRAINT "invites_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tournaments" ADD CONSTRAINT "tournaments_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clubs" ADD CONSTRAINT "clubs_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tournaments_program_id_idx" ON "tournaments" USING btree ("program_id");--> statement-breakpoint
CREATE INDEX "clubs_program_id_idx" ON "clubs" USING btree ("program_id");