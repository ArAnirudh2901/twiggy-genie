CREATE TABLE "approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"way" text NOT NULL,
	"app" text NOT NULL,
	"action" text NOT NULL,
	"confirmation_id" text,
	"order_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_at" timestamp with time zone,
	"approved" boolean,
	CONSTRAINT "approval_names_one" CHECK (("approvals"."action" = 'place' and "approvals"."confirmation_id" is not null and "approvals"."order_id" is null) or ("approvals"."action" = 'cancel' and "approvals"."order_id" is not null and "approvals"."confirmation_id" is null))
);
--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_confirmation_id_confirmations_id_fk" FOREIGN KEY ("confirmation_id") REFERENCES "public"."confirmations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approvals_user" ON "approvals" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "approvals_open" ON "approvals" USING btree ("user_id") WHERE "approvals"."decided_at" is null;--> statement-breakpoint
CREATE INDEX "approvals_confirmation" ON "approvals" USING btree ("confirmation_id") WHERE "approvals"."confirmation_id" is not null;--> statement-breakpoint
CREATE INDEX "approvals_order" ON "approvals" USING btree ("order_id") WHERE "approvals"."order_id" is not null;