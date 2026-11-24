CREATE TYPE "public"."rating_source" AS ENUM('hall', 'free_play');--> statement-breakpoint
CREATE TABLE "rating_games" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"club_id" uuid NOT NULL,
	"source" "rating_source" NOT NULL,
	"source_ref" text,
	"sequence" integer NOT NULL,
	"white_player_id" uuid,
	"black_player_id" uuid,
	"white_name" text NOT NULL,
	"black_name" text NOT NULL,
	"white_rating_before" integer NOT NULL,
	"black_rating_before" integer NOT NULL,
	"white_rating_after" integer NOT NULL,
	"black_rating_after" integer NOT NULL,
	"result" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rating_games" ADD CONSTRAINT "rating_games_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rating_games" ADD CONSTRAINT "rating_games_white_player_id_club_players_id_fk" FOREIGN KEY ("white_player_id") REFERENCES "public"."club_players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rating_games" ADD CONSTRAINT "rating_games_black_player_id_club_players_id_fk" FOREIGN KEY ("black_player_id") REFERENCES "public"."club_players"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rating_games_club_created_idx" ON "rating_games" USING btree ("club_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rating_games_club_source_ref_idx" ON "rating_games" USING btree ("club_id","source","source_ref");