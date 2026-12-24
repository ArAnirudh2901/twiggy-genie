-- Until now a person had one cart, keyed by their id. It becomes their main cart.
ALTER TABLE "carts" DROP CONSTRAINT "carts_pkey";--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "main" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "incognito" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "carts" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "confirmations" ADD COLUMN "cart_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "cart_id" uuid;--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cart_id" uuid;--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "cart_id" uuid;--> statement-breakpoint
UPDATE "carts" SET "main" = true;--> statement-breakpoint
UPDATE "confirmations" c SET "cart_id" = k."id" FROM "carts" k WHERE k."user_id" = c."user_id";--> statement-breakpoint
UPDATE "tokens" t SET "cart_id" = k."id" FROM "carts" k WHERE k."user_id" = t."user_id" AND t."kind" = 'group';--> statement-breakpoint
DELETE FROM "conversations" WHERE "state"->'history' IS NULL;--> statement-breakpoint
-- The newest chat keeps the cart. Older chats get an empty one each.
UPDATE "conversations" c SET "cart_id" = k."id" FROM (SELECT DISTINCT ON ("user_id") "id", "user_id" FROM "conversations" ORDER BY "user_id", "updated_at" DESC) l JOIN "carts" k ON k."user_id" = l."user_id" WHERE c."id" = l."id";--> statement-breakpoint
UPDATE "conversations" SET "cart_id" = gen_random_uuid() WHERE "cart_id" IS NULL;--> statement-breakpoint
INSERT INTO "carts" ("id", "user_id") SELECT c."cart_id", c."user_id" FROM "conversations" c WHERE NOT EXISTS (SELECT 1 FROM "carts" k WHERE k."id" = c."cart_id");--> statement-breakpoint
UPDATE "carts" k SET "updated_at" = c."updated_at" FROM "conversations" c WHERE c."cart_id" = k."id";--> statement-breakpoint
UPDATE "conversations" SET "title" = left("state"->'history'->0->>'text', 60);--> statement-breakpoint
ALTER TABLE "confirmations" ALTER COLUMN "cart_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "conversations" ALTER COLUMN "cart_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "confirmations" ADD CONSTRAINT "confirmations_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_cart_id_carts_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."carts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "carts_user" ON "carts" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "carts_main" ON "carts" USING btree ("user_id") WHERE "carts"."main";--> statement-breakpoint
CREATE INDEX "carts_incognito" ON "carts" USING btree ("updated_at") WHERE "carts"."incognito";--> statement-breakpoint
CREATE INDEX "confirmations_cart" ON "confirmations" USING btree ("cart_id");--> statement-breakpoint
CREATE INDEX "orders_cart" ON "orders" USING btree ("cart_id","placed_at");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_cart_id_unique" UNIQUE("cart_id");
