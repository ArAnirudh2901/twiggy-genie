ALTER TABLE "users" ADD COLUMN "loved" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "disliked" text[] DEFAULT '{}'::text[] NOT NULL;