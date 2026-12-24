CREATE TABLE "plans" (
	"user_id" uuid NOT NULL,
	"day" text NOT NULL,
	"dish_id" text NOT NULL,
	"max_price" integer NOT NULL,
	"skipped" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "plans_user_id_day_pk" PRIMARY KEY("user_id","day")
);
--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;