-- Generated from packages/context/server/db/migrations. Do not edit.

CREATE SCHEMA IF NOT EXISTS app;

-- 0000_development_probe
CREATE TABLE "app"."development_probe" (
	"id" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"observed_at" timestamp with time zone NOT NULL
);

-- 0001_track_a_core_tables
CREATE TABLE "app"."accumulation_baseline" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"vehicle_ref" text,
	"data_mode" text NOT NULL,
	"proposal_id" uuid NOT NULL,
	"proposal_version" integer NOT NULL,
	"routine_ref" text,
	"routine_version" text,
	"place_id" uuid NOT NULL,
	"item" text NOT NULL,
	"baseline_visit_id" uuid,
	"baseline_at" timestamp with time zone NOT NULL,
	"baseline_odometer_km" double precision,
	"threshold_days" integer,
	"threshold_km" double precision,
	"threshold_source" text NOT NULL,
	"next_due_at" timestamp with time zone,
	"state" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "accumulation_baseline_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "accumulation_baseline_item_check" CHECK ("item" IN ('visit', 'engine_oil', 'tire', 'other')),
	CONSTRAINT "accumulation_baseline_threshold_source_check" CHECK ("threshold_source" IN ('official', 'user', 'history')),
	CONSTRAINT "accumulation_baseline_state_check" CHECK ("state" IN ('active', 'dormant')),
	CONSTRAINT "accumulation_baseline_threshold_check" CHECK ("threshold_days" IS NOT NULL OR "threshold_km" IS NOT NULL),
	CONSTRAINT "accumulation_baseline_routine_check" CHECK (("routine_ref" IS NULL) = ("routine_version" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "app"."destination_observation" (
	"evidence_id" uuid PRIMARY KEY NOT NULL,
	"intent_event" text NOT NULL,
	"destination_name" text,
	"has_destination" boolean NOT NULL,
	"planned_duration_s" integer,
	"planned_distance_m" integer,
	CONSTRAINT "destination_observation_intent_event_check" CHECK ("intent_event" IN ('route_started', 'route_cancelled', 'destination_read'))
);
--> statement-breakpoint
CREATE TABLE "app"."evidence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"vehicle_ref" text,
	"data_mode" text NOT NULL,
	"data_origin" text NOT NULL,
	"usage_scope" text NOT NULL,
	"usage_stopped_at" timestamp with time zone,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"basis" text NOT NULL,
	"status" text NOT NULL,
	"scenario_ref" text,
	"place_id" uuid,
	"received_at" timestamp with time zone NOT NULL,
	"device_received_at" timestamp with time zone,
	"observed_at" timestamp with time zone,
	"last_confirmed_at" timestamp with time zone,
	"device_ref" text,
	"source_version" text,
	"error_detail" text,
	CONSTRAINT "evidence_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "evidence_data_origin_check" CHECK ("data_origin" IN ('synthetic_seed', 'emulator_live', 'vehicle_live', 'user_input', 'external_api')),
	CONSTRAINT "evidence_usage_scope_check" CHECK ("usage_scope" IN ('allowed', 'not_allowed')),
	CONSTRAINT "evidence_kind_check" CHECK ("kind" IN ('bookmark_list', 'recent_destination_list', 'current_destination', 'visit', 'vehicle_state', 'user_declaration', 'user_feedback')),
	CONSTRAINT "evidence_source_check" CHECK ("source" IN ('navihelper', 'vehicle', 'fused_location', 'user')),
	CONSTRAINT "evidence_basis_check" CHECK ("basis" IN ('observed', 'registered', 'user_confirmed', 'inferred', 'intended')),
	CONSTRAINT "evidence_status_check" CHECK ("status" IN ('present', 'confirmed_absent', 'fetch_failed', 'unsupported')),
	CONSTRAINT "evidence_test_only_origin_check" CHECK ("data_origin" NOT IN ('synthetic_seed', 'emulator_live') OR "data_mode" = 'test')
);
--> statement-breakpoint
CREATE TABLE "app"."evidence_ingest_event" (
	"subject_ref" text NOT NULL,
	"event_ref" text NOT NULL,
	"request_digest" text NOT NULL,
	"evidence_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"result" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "evidence_ingest_event_subject_ref_event_ref_pk" PRIMARY KEY("subject_ref","event_ref"),
	CONSTRAINT "evidence_ingest_event_kind_check" CHECK ("kind" IN ('bookmark_list', 'recent_destination_list', 'current_destination', 'visit', 'vehicle_state', 'user_declaration', 'user_feedback')),
	CONSTRAINT "evidence_ingest_event_result_check" CHECK ("result" IN ('created', 'unchanged'))
);
--> statement-breakpoint
CREATE TABLE "app"."geofence" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"data_mode" text NOT NULL,
	"data_origin" text NOT NULL,
	"place_id" uuid NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"radius_m" real NOT NULL,
	"alert_ref" text,
	"requested_at" timestamp with time zone NOT NULL,
	"registered_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	CONSTRAINT "geofence_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "geofence_data_origin_check" CHECK ("data_origin" IN ('synthetic_seed', 'emulator_live', 'vehicle_live', 'user_input', 'external_api')),
	CONSTRAINT "geofence_test_only_origin_check" CHECK ("data_origin" NOT IN ('synthetic_seed', 'emulator_live') OR "data_mode" = 'test'),
	CONSTRAINT "geofence_radius_check" CHECK ("radius_m" > 0)
);
--> statement-breakpoint
CREATE TABLE "app"."outbox_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"data_mode" text NOT NULL,
	"event_type" text NOT NULL,
	"event_key" text NOT NULL,
	"aggregate_ref" text NOT NULL,
	"payload" jsonb NOT NULL,
	"target" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone NOT NULL,
	"delivered_at" timestamp with time zone,
	CONSTRAINT "outbox_event_key_unique" UNIQUE("event_key"),
	CONSTRAINT "outbox_event_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "outbox_event_event_type_check" CHECK ("event_type" IN ('routine_approval_requested', 'baseline_updated')),
	CONSTRAINT "outbox_event_target_check" CHECK ("target" IN ('automation')),
	CONSTRAINT "outbox_event_status_check" CHECK ("status" IN ('pending', 'sending', 'delivered', 'failed', 'dead')),
	CONSTRAINT "outbox_event_attempts_check" CHECK ("attempts" >= 0),
	CONSTRAINT "outbox_event_delivered_check" CHECK (("status" = 'delivered') = ("delivered_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "app"."pattern_evidence" (
	"pattern_id" uuid NOT NULL,
	"evidence_id" uuid NOT NULL,
	CONSTRAINT "pattern_evidence_pattern_id_evidence_id_pk" PRIMARY KEY("pattern_id","evidence_id")
);
--> statement-breakpoint
CREATE TABLE "app"."personal_pattern" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"vehicle_ref" text,
	"data_mode" text NOT NULL,
	"pattern_kind" text NOT NULL,
	"place_id" uuid,
	"state_target" text,
	"window_start" timestamp with time zone NOT NULL,
	"window_end" timestamp with time zone NOT NULL,
	"evidence_count" integer NOT NULL,
	"estimate" jsonb NOT NULL,
	"uncertainty" jsonb,
	"method_version" text NOT NULL,
	"includes_synthetic" boolean NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "personal_pattern_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "personal_pattern_pattern_kind_check" CHECK ("pattern_kind" IN ('visit_cycle', 'daily_distance', 'commute_departure')),
	CONSTRAINT "personal_pattern_state_target_check" CHECK ("state_target" IN ('engine_oil')),
	CONSTRAINT "personal_pattern_window_check" CHECK ("window_start" <= "window_end")
);
--> statement-breakpoint
CREATE TABLE "app"."place" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"data_mode" text NOT NULL,
	"data_origin" text NOT NULL,
	"usage_scope" text NOT NULL,
	"usage_stopped_at" timestamp with time zone,
	"name" text,
	"address" text,
	"latitude" double precision,
	"longitude" double precision,
	"poi_id" text,
	"poi_sub_id" text,
	"poi_provider" text,
	"place_source" text NOT NULL,
	"category" text,
	"category_source" text,
	"sensitive" boolean NOT NULL,
	"learning_excluded_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "place_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "place_data_origin_check" CHECK ("data_origin" IN ('synthetic_seed', 'emulator_live', 'vehicle_live', 'user_input', 'external_api')),
	CONSTRAINT "place_usage_scope_check" CHECK ("usage_scope" IN ('allowed', 'not_allowed')),
	CONSTRAINT "place_place_source_check" CHECK ("place_source" IN ('registered', 'intended', 'observed', 'user')),
	CONSTRAINT "place_category_check" CHECK ("category" IN ('home', 'office', 'maintenance', 'fuel_charge', 'mart', 'school', 'family', 'medical', 'religious', 'other')),
	CONSTRAINT "place_category_source_check" CHECK ("category_source" IN ('rule', 'ai', 'user')),
	CONSTRAINT "place_category_pair_check" CHECK (("category" IS NULL) = ("category_source" IS NULL)),
	CONSTRAINT "place_test_only_origin_check" CHECK ("data_origin" NOT IN ('synthetic_seed', 'emulator_live') OR "data_mode" = 'test')
);
--> statement-breakpoint
CREATE TABLE "app"."place_list_item" (
	"evidence_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"category" text,
	"has_content" boolean,
	"place_id" uuid,
	CONSTRAINT "place_list_item_evidence_id_position_pk" PRIMARY KEY("evidence_id","position"),
	CONSTRAINT "place_list_item_category_check" CHECK ("category" IN ('HOME', 'OFFICE', 'EV_CHARGING_STATION', 'DEFAULT'))
);
--> statement-breakpoint
CREATE TABLE "app"."place_visit" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"vehicle_ref" text,
	"data_mode" text NOT NULL,
	"place_id" uuid NOT NULL,
	"arrived_at" timestamp with time zone NOT NULL,
	"departed_at" timestamp with time zone,
	"time_precision" text NOT NULL,
	"strength" text NOT NULL,
	"method_version" text NOT NULL,
	"includes_synthetic" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "place_visit_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "place_visit_time_precision_check" CHECK ("time_precision" IN ('exact', 'approximate')),
	CONSTRAINT "place_visit_strength_check" CHECK ("strength" IN ('certain', 'observed')),
	CONSTRAINT "place_visit_order_check" CHECK ("departed_at" IS NULL OR "arrived_at" <= "departed_at")
);
--> statement-breakpoint
CREATE TABLE "app"."place_visit_evidence" (
	"visit_id" uuid NOT NULL,
	"evidence_id" uuid NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "place_visit_evidence_visit_id_evidence_id_pk" PRIMARY KEY("visit_id","evidence_id"),
	CONSTRAINT "place_visit_evidence_role_check" CHECK ("role" IN ('arrival', 'departure', 'intent', 'merged'))
);
--> statement-breakpoint
CREATE TABLE "app"."proposal_evidence" (
	"proposal_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"evidence_id" uuid NOT NULL,
	"role" text NOT NULL,
	CONSTRAINT "proposal_evidence_proposal_id_version_evidence_id_pk" PRIMARY KEY("proposal_id","version","evidence_id"),
	CONSTRAINT "proposal_evidence_role_check" CHECK ("role" IN ('primary', 'supporting'))
);
--> statement-breakpoint
CREATE TABLE "app"."proposal_response" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"proposal_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"response" text NOT NULL,
	"modification" jsonb,
	"command_ref" text NOT NULL,
	"request_digest" text NOT NULL,
	"device_ref" text,
	"responded_at" timestamp with time zone NOT NULL,
	"approval_request_ref" text,
	"approval_state" text,
	"approval_state_at" timestamp with time zone,
	"approval_detail" jsonb,
	CONSTRAINT "proposal_response_command_unique" UNIQUE("subject_ref","command_ref"),
	CONSTRAINT "proposal_response_response_check" CHECK ("response" IN ('approved', 'approved_modified', 'rejected', 'postponed')),
	CONSTRAINT "proposal_response_approval_state_check" CHECK ("approval_state" IN ('pending', 'succeeded', 'failed', 'conflict', 'unknown')),
	CONSTRAINT "proposal_response_approval_only_check" CHECK ("approval_state" IS NULL OR "response" IN ('approved', 'approved_modified'))
);
--> statement-breakpoint
CREATE TABLE "app"."routine_proposal" (
	"proposal_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"subject_ref" text NOT NULL,
	"vehicle_ref" text,
	"data_mode" text NOT NULL,
	"proposal_type" text NOT NULL,
	"routine_kind" text NOT NULL,
	"mode" text NOT NULL,
	"confidence_level" text,
	"place_id" uuid,
	"state_target" text,
	"pattern_id" uuid,
	"base_routine_ref" text,
	"base_routine_version" text,
	"estimated_condition" jsonb NOT NULL,
	"check_items" jsonb NOT NULL,
	"explanation" text,
	"explanation_source" text,
	"status" text NOT NULL,
	"hidden_until" timestamp with time zone,
	"approved_routine_ref" text,
	"approved_routine_version" text,
	"includes_synthetic" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "routine_proposal_proposal_id_version_pk" PRIMARY KEY("proposal_id","version"),
	CONSTRAINT "routine_proposal_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "routine_proposal_proposal_type_check" CHECK ("proposal_type" IN ('movement', 'state')),
	CONSTRAINT "routine_proposal_routine_kind_check" CHECK ("routine_kind" IN ('commute', 'accumulation', 'maintenance')),
	CONSTRAINT "routine_proposal_mode_check" CHECK ("mode" IN ('timed', 'confirm', 'ask', 'propose', 'adjust', 'continue')),
	CONSTRAINT "routine_proposal_confidence_level_check" CHECK ("confidence_level" IN ('frequent', 'sometimes')),
	CONSTRAINT "routine_proposal_explanation_source_check" CHECK ("explanation_source" IN ('template', 'ai')),
	CONSTRAINT "routine_proposal_state_target_check" CHECK ("state_target" IN ('engine_oil')),
	CONSTRAINT "routine_proposal_status_check" CHECK ("status" IN ('proposed', 'approved', 'rejected', 'superseded', 'withdrawn')),
	CONSTRAINT "routine_proposal_version_check" CHECK ("version" >= 1),
	CONSTRAINT "routine_proposal_mode_kind_check" CHECK (("routine_kind" = 'commute') = ("mode" IN ('timed', 'confirm'))),
	CONSTRAINT "routine_proposal_explanation_pair_check" CHECK (("explanation" IS NULL) = ("explanation_source" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "app"."user_declaration" (
	"evidence_id" uuid PRIMARY KEY NOT NULL,
	"declaration_key" text NOT NULL,
	"value_number" double precision,
	"value_text" text,
	"value_date" date,
	"time_zone" text,
	"unit" text,
	"replaces_evidence_id" uuid,
	"place_visit_id" uuid,
	CONSTRAINT "user_declaration_declaration_key_check" CHECK ("declaration_key" IN ('engine_kind', 'last_engine_oil_change_date', 'last_engine_oil_change_odometer', 'engine_oil_change_interval_km', 'engine_oil_change_interval_months', 'visit_interval_days', 'maintenance_item_done')),
	CONSTRAINT "user_declaration_date_zone_check" CHECK ("value_date" IS NULL OR "time_zone" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "app"."user_feedback" (
	"evidence_id" uuid PRIMARY KEY NOT NULL,
	"feedback_kind" text NOT NULL,
	"target_kind" text NOT NULL,
	"target_ref" text NOT NULL,
	"target_version" text,
	CONSTRAINT "user_feedback_feedback_kind_check" CHECK ("feedback_kind" IN ('viewed', 'completed', 'visit_confirmed', 'resolved_observed')),
	CONSTRAINT "user_feedback_target_kind_check" CHECK ("target_kind" IN ('proposal', 'routine', 'execution', 'place', 'place_visit'))
);
--> statement-breakpoint
CREATE TABLE "app"."vehicle_state_reading" (
	"evidence_id" uuid PRIMARY KEY NOT NULL,
	"metric" text NOT NULL,
	"area" text,
	"value_number" double precision,
	"value_text" text,
	"unit" text,
	"range_min" double precision,
	"range_max" double precision,
	CONSTRAINT "vehicle_state_reading_metric_check" CHECK ("metric" IN ('odometer_km', 'range_remaining_m', 'ev_soc_percent', 'gear', 'brake_pedal', 'door_lock', 'window_position', 'hvac_power', 'cabin_temperature_c', 'fuel_percent', 'engine_oil_level', 'washer_fluid_low')),
	CONSTRAINT "vehicle_state_reading_one_value_check" CHECK (num_nonnulls("value_number", "value_text") <= 1)
);
--> statement-breakpoint
CREATE TABLE "app"."visit_observation" (
	"evidence_id" uuid PRIMARY KEY NOT NULL,
	"visit_kind" text NOT NULL,
	"place_link" text NOT NULL,
	"geofence_id" uuid,
	"linked_evidence_id" uuid,
	"trip_duration_s" integer,
	"trip_distance_m" integer,
	CONSTRAINT "visit_observation_visit_kind_check" CHECK ("visit_kind" IN ('geofence_enter', 'geofence_exit', 'nav_arrival')),
	CONSTRAINT "visit_observation_place_link_check" CHECK ("place_link" IN ('direct', 'inferred', 'none'))
);
--> statement-breakpoint
ALTER TABLE "app"."accumulation_baseline" ADD CONSTRAINT "accumulation_baseline_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."accumulation_baseline" ADD CONSTRAINT "accumulation_baseline_baseline_visit_id_place_visit_id_fk" FOREIGN KEY ("baseline_visit_id") REFERENCES "app"."place_visit"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."accumulation_baseline" ADD CONSTRAINT "accumulation_baseline_proposal_fk" FOREIGN KEY ("proposal_id","proposal_version") REFERENCES "app"."routine_proposal"("proposal_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."destination_observation" ADD CONSTRAINT "destination_observation_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."evidence" ADD CONSTRAINT "evidence_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."evidence_ingest_event" ADD CONSTRAINT "evidence_ingest_event_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."geofence" ADD CONSTRAINT "geofence_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."pattern_evidence" ADD CONSTRAINT "pattern_evidence_pattern_id_personal_pattern_id_fk" FOREIGN KEY ("pattern_id") REFERENCES "app"."personal_pattern"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."pattern_evidence" ADD CONSTRAINT "pattern_evidence_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."personal_pattern" ADD CONSTRAINT "personal_pattern_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."place_list_item" ADD CONSTRAINT "place_list_item_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."place_list_item" ADD CONSTRAINT "place_list_item_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."place_visit" ADD CONSTRAINT "place_visit_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."place_visit_evidence" ADD CONSTRAINT "place_visit_evidence_visit_id_place_visit_id_fk" FOREIGN KEY ("visit_id") REFERENCES "app"."place_visit"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."place_visit_evidence" ADD CONSTRAINT "place_visit_evidence_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."proposal_evidence" ADD CONSTRAINT "proposal_evidence_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."proposal_evidence" ADD CONSTRAINT "proposal_evidence_proposal_fk" FOREIGN KEY ("proposal_id","version") REFERENCES "app"."routine_proposal"("proposal_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."proposal_response" ADD CONSTRAINT "proposal_response_proposal_fk" FOREIGN KEY ("proposal_id","version") REFERENCES "app"."routine_proposal"("proposal_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."routine_proposal" ADD CONSTRAINT "routine_proposal_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."routine_proposal" ADD CONSTRAINT "routine_proposal_pattern_id_personal_pattern_id_fk" FOREIGN KEY ("pattern_id") REFERENCES "app"."personal_pattern"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_declaration" ADD CONSTRAINT "user_declaration_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_declaration" ADD CONSTRAINT "user_declaration_replaces_evidence_id_evidence_id_fk" FOREIGN KEY ("replaces_evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_declaration" ADD CONSTRAINT "user_declaration_place_visit_id_place_visit_id_fk" FOREIGN KEY ("place_visit_id") REFERENCES "app"."place_visit"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_feedback" ADD CONSTRAINT "user_feedback_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."vehicle_state_reading" ADD CONSTRAINT "vehicle_state_reading_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."visit_observation" ADD CONSTRAINT "visit_observation_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."visit_observation" ADD CONSTRAINT "visit_observation_geofence_id_geofence_id_fk" FOREIGN KEY ("geofence_id") REFERENCES "app"."geofence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."visit_observation" ADD CONSTRAINT "visit_observation_linked_evidence_id_evidence_id_fk" FOREIGN KEY ("linked_evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accumulation_baseline_routine_unique" ON "app"."accumulation_baseline" USING btree ("subject_ref","routine_ref","item") WHERE "routine_ref" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "geofence_alert_unique" ON "app"."geofence" USING btree ("subject_ref","alert_ref") WHERE "alert_ref" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "outbox_event_due_idx" ON "app"."outbox_event" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE UNIQUE INDEX "place_poi_unique" ON "app"."place" USING btree ("subject_ref","data_mode",coalesce("poi_provider", ''),"poi_id",coalesce("poi_sub_id", '')) WHERE "poi_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "user_declaration_replaces_unique" ON "app"."user_declaration" USING btree ("replaces_evidence_id") WHERE "replaces_evidence_id" IS NOT NULL;

-- 0002_routine_reactions
CREATE TABLE "app"."routine_tuning" (
	"proposal_id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"data_mode" text NOT NULL,
	"suppressed_until" timestamp with time zone,
	"blocked" boolean NOT NULL,
	"reason" text,
	"reject_count" integer NOT NULL,
	"postpone_streak" integer NOT NULL,
	"skip_streak" integer NOT NULL,
	"snooze_count" integer NOT NULL,
	"user_value" jsonb,
	"adjustment" text,
	"last_reaction_at" timestamp with time zone NOT NULL,
	"method_version" text NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "routine_tuning_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "routine_tuning_reason_check" CHECK ("reason" IN ('rejected', 'rejected_twice', 'postponed_twice', 'routine_deleted', 'routine_disabled')),
	CONSTRAINT "routine_tuning_adjustment_check" CHECK ("adjustment" IN ('repeated_skips', 'repeated_snoozes'))
);
--> statement-breakpoint
ALTER TABLE "app"."evidence" DROP CONSTRAINT "evidence_source_check";--> statement-breakpoint
ALTER TABLE "app"."user_feedback" DROP CONSTRAINT "user_feedback_feedback_kind_check";--> statement-breakpoint
CREATE INDEX "routine_tuning_subject_idx" ON "app"."routine_tuning" USING btree ("subject_ref");--> statement-breakpoint
ALTER TABLE "app"."evidence" ADD CONSTRAINT "evidence_source_check" CHECK ("source" IN ('navihelper', 'vehicle', 'fused_location', 'user', 'automation'));--> statement-breakpoint
ALTER TABLE "app"."user_feedback" ADD CONSTRAINT "user_feedback_feedback_kind_check" CHECK ("feedback_kind" IN ('viewed', 'completed', 'visit_confirmed', 'resolved_observed', 'routine_deleted', 'routine_disabled', 'routine_enabled', 'execution_skipped', 'alert_snoozed', 'execution_succeeded', 'execution_failed', 'execution_unconfirmed', 'execution_expired'));

-- 0003_proposal_released
ALTER TABLE "app"."user_feedback" DROP CONSTRAINT "user_feedback_feedback_kind_check";--> statement-breakpoint
ALTER TABLE "app"."user_feedback" ADD CONSTRAINT "user_feedback_feedback_kind_check" CHECK ("feedback_kind" IN ('viewed', 'completed', 'visit_confirmed', 'resolved_observed', 'proposal_released', 'routine_deleted', 'routine_disabled', 'routine_enabled', 'execution_skipped', 'alert_snoozed', 'execution_succeeded', 'execution_failed', 'execution_unconfirmed', 'execution_expired'));

-- 0004_external_api_call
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

-- 0005_routine_adjustment
ALTER TABLE "app"."outbox_event" DROP CONSTRAINT "outbox_event_event_type_check";--> statement-breakpoint
ALTER TABLE "app"."routine_proposal" DROP CONSTRAINT "routine_proposal_mode_kind_check";--> statement-breakpoint
ALTER TABLE "app"."outbox_event" ADD CONSTRAINT "outbox_event_event_type_check" CHECK ("event_type" IN ('routine_approval_requested', 'baseline_updated', 'routine_adjustment_requested'));--> statement-breakpoint
ALTER TABLE "app"."routine_proposal" ADD CONSTRAINT "routine_proposal_mode_kind_check" CHECK (("routine_kind" = 'commute') = ("mode" IN ('timed', 'confirm', 'adjust')));

-- 0006_adjust_any_routine
ALTER TABLE "app"."routine_proposal" DROP CONSTRAINT "routine_proposal_mode_kind_check";--> statement-breakpoint
ALTER TABLE "app"."routine_proposal" ADD CONSTRAINT "routine_proposal_mode_kind_check" CHECK ("mode" = 'adjust' OR ("routine_kind" = 'commute') = ("mode" IN ('timed', 'confirm')));
