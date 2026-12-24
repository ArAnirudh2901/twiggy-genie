ALTER TABLE "carts" ADD COLUMN "kitchen" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "discount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "offer_code" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "kitchen" text DEFAULT 'any' NOT NULL;