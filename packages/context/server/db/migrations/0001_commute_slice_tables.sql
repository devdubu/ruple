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
	CONSTRAINT "evidence_basis_check" CHECK ("basis" IN ('observed', 'registered', 'user_confirmed', 'inferred')),
	CONSTRAINT "evidence_status_check" CHECK ("status" IN ('present', 'confirmed_absent', 'fetch_failed', 'unsupported')),
	CONSTRAINT "evidence_test_only_origin_check" CHECK ("data_origin" NOT IN ('synthetic_seed', 'emulator_live') OR "data_mode" = 'test')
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
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "place_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "place_data_origin_check" CHECK ("data_origin" IN ('synthetic_seed', 'emulator_live', 'vehicle_live', 'user_input', 'external_api')),
	CONSTRAINT "place_usage_scope_check" CHECK ("usage_scope" IN ('allowed', 'not_allowed')),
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
	"place_id" uuid,
	"state_target" text,
	"pattern_id" uuid,
	"base_routine_ref" text,
	"base_routine_version" text,
	"estimated_condition" jsonb NOT NULL,
	"check_items" jsonb NOT NULL,
	"explanation" text,
	"status" text NOT NULL,
	"approved_routine_ref" text,
	"approved_routine_version" text,
	"includes_synthetic" boolean NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "routine_proposal_proposal_id_version_pk" PRIMARY KEY("proposal_id","version"),
	CONSTRAINT "routine_proposal_data_mode_check" CHECK ("data_mode" IN ('test', 'real')),
	CONSTRAINT "routine_proposal_proposal_type_check" CHECK ("proposal_type" IN ('movement', 'state')),
	CONSTRAINT "routine_proposal_state_target_check" CHECK ("state_target" IN ('engine_oil')),
	CONSTRAINT "routine_proposal_status_check" CHECK ("status" IN ('proposed', 'approved', 'rejected', 'superseded', 'withdrawn')),
	CONSTRAINT "routine_proposal_version_check" CHECK ("version" >= 1)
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
ALTER TABLE "app"."evidence" ADD CONSTRAINT "evidence_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."geofence" ADD CONSTRAINT "geofence_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."pattern_evidence" ADD CONSTRAINT "pattern_evidence_pattern_id_personal_pattern_id_fk" FOREIGN KEY ("pattern_id") REFERENCES "app"."personal_pattern"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."pattern_evidence" ADD CONSTRAINT "pattern_evidence_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."personal_pattern" ADD CONSTRAINT "personal_pattern_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."place_list_item" ADD CONSTRAINT "place_list_item_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."place_list_item" ADD CONSTRAINT "place_list_item_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."proposal_evidence" ADD CONSTRAINT "proposal_evidence_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."proposal_evidence" ADD CONSTRAINT "proposal_evidence_proposal_fk" FOREIGN KEY ("proposal_id","version") REFERENCES "app"."routine_proposal"("proposal_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."proposal_response" ADD CONSTRAINT "proposal_response_proposal_fk" FOREIGN KEY ("proposal_id","version") REFERENCES "app"."routine_proposal"("proposal_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."routine_proposal" ADD CONSTRAINT "routine_proposal_place_id_place_id_fk" FOREIGN KEY ("place_id") REFERENCES "app"."place"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."routine_proposal" ADD CONSTRAINT "routine_proposal_pattern_id_personal_pattern_id_fk" FOREIGN KEY ("pattern_id") REFERENCES "app"."personal_pattern"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."visit_observation" ADD CONSTRAINT "visit_observation_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."visit_observation" ADD CONSTRAINT "visit_observation_geofence_id_geofence_id_fk" FOREIGN KEY ("geofence_id") REFERENCES "app"."geofence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."visit_observation" ADD CONSTRAINT "visit_observation_linked_evidence_id_evidence_id_fk" FOREIGN KEY ("linked_evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "geofence_alert_unique" ON "app"."geofence" USING btree ("subject_ref","alert_ref") WHERE "alert_ref" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "place_poi_unique" ON "app"."place" USING btree ("subject_ref","data_mode",coalesce("poi_provider", ''),"poi_id",coalesce("poi_sub_id", '')) WHERE "poi_id" IS NOT NULL;