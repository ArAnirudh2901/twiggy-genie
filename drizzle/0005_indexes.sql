CREATE INDEX "confirmations_order" ON "confirmations" USING btree ("order_id") WHERE "confirmations"."order_id" is not null;--> statement-breakpoint
CREATE INDEX "tokens_cart" ON "tokens" USING btree ("cart_id") WHERE "tokens"."cart_id" is not null;--> statement-breakpoint
CREATE INDEX "traces_user" ON "traces" USING btree ("user_id") WHERE "traces"."user_id" is not null;