CREATE TABLE "app"."external_api_call" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"operation" text NOT NULL,
	"cache_key" text NOT NULL,
	"outcome" text NOT NULL,
	"result" jsonb NOT NULL,
	"called_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "external_api_call_provider_check" CHECK ("provider" IN ('tmap')),
	CONSTRAINT "external_api_call_operation_check" CHECK ("operation" IN ('car_route', 'car_prediction', 'transit_route', 'place_search')),
	CONSTRAINT "external_api_call_outcome_check" CHECK ("outcome" IN ('ok', 'unavailable'))
);
--> statement-breakpoint
ALTER TABLE "app"."user_declaration" DROP CONSTRAINT "user_declaration_declaration_key_check";--> statement-breakpoint
CREATE INDEX "external_api_call_lookup_idx" ON "app"."external_api_call" USING btree ("cache_key","called_at");--> statement-breakpoint
CREATE INDEX "external_api_call_count_idx" ON "app"."external_api_call" USING btree ("provider","operation","called_at");--> statement-breakpoint
ALTER TABLE "app"."user_declaration" ADD CONSTRAINT "user_declaration_declaration_key_check" CHECK ("declaration_key" IN ('engine_kind', 'last_engine_oil_change_date', 'last_engine_oil_change_odometer', 'engine_oil_change_interval_km', 'engine_oil_change_interval_months', 'visit_interval_days', 'maintenance_item_done', 'place_category_confirmed'));