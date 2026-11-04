CREATE TABLE "app"."command_receipt" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"device_ref" text,
	"command_ref" text NOT NULL,
	"request_digest" text NOT NULL,
	"kind" text NOT NULL,
	"target_ref" text,
	"seen_version" integer,
	"result" jsonb NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "command_receipt_subject_command" UNIQUE("subject_ref","command_ref"),
	CONSTRAINT "command_receipt_kind" CHECK ("kind" in ('approve_or_create_routine', 'update_routine', 'toggle_routine', 'delete_routine', 'execution_command'))
);
--> statement-breakpoint
CREATE TABLE "app"."evaluation_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"routine_id" uuid NOT NULL,
	"routine_version" integer NOT NULL,
	"evaluated_at" timestamp with time zone NOT NULL,
	"clock_mode" text NOT NULL,
	"evidence_status" text NOT NULL,
	"outcome" text NOT NULL,
	"execution_id" uuid,
	"detail" text,
	CONSTRAINT "evaluation_log_clock_mode" CHECK ("clock_mode" in ('real', 'test')),
	CONSTRAINT "evaluation_log_evidence_status" CHECK ("evidence_status" in ('present', 'stale', 'fetch_failed', 'not_needed')),
	CONSTRAINT "evaluation_log_outcome" CHECK ("outcome" in ('planned', 'waiting', 'not_met', 'skipped'))
);
--> statement-breakpoint
CREATE TABLE "app"."execution" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"data_mode" text NOT NULL,
	"vehicle_ref" text,
	"routine_id" uuid NOT NULL,
	"routine_version" integer NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"cancel_reason" text,
	"attempt" integer DEFAULT 0 NOT NULL,
	"evidence_ref" text,
	"snoozed_until" timestamp with time zone,
	"snooze_count" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone,
	"vehicle_action_ref" text,
	"presentation_ref" text,
	"last_error" text,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "execution_data_mode" CHECK ("data_mode" in ('test', 'real')),
	CONSTRAINT "execution_status" CHECK ("status" in ('planned', 'due', 'requested', 'accepted', 'in_progress', 'succeeded', 'failed', 'unconfirmed', 'snoozed', 'cancelled', 'expired')),
	CONSTRAINT "execution_cancel_reason" CHECK ("cancel_reason" is null or "cancel_reason" in ('user_skip', 'user_cancel', 'routine_changed', 'routine_deleted', 'consent_revoked')),
	CONSTRAINT "execution_cancel_reason_only_when_cancelled" CHECK ("cancel_reason" is null or "status" = 'cancelled'),
	CONSTRAINT "execution_counts_non_negative" CHECK ("attempt" >= 0 and "snooze_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "app"."execution_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"execution_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"source" text NOT NULL,
	"command_ref" text,
	"report_ref" text,
	"at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"payload" jsonb,
	CONSTRAINT "execution_event_from_status" CHECK ("from_status" is null or "from_status" in ('planned', 'due', 'requested', 'accepted', 'in_progress', 'succeeded', 'failed', 'unconfirmed', 'snoozed', 'cancelled', 'expired')),
	CONSTRAINT "execution_event_to_status" CHECK ("to_status" in ('planned', 'due', 'requested', 'accepted', 'in_progress', 'succeeded', 'failed', 'unconfirmed', 'snoozed', 'cancelled', 'expired')),
	CONSTRAINT "execution_event_source" CHECK ("source" in ('system', 'user', 'vehicle_report', 'delivery_receipt'))
);
--> statement-breakpoint
CREATE TABLE "app"."notification_policy" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"routine_id" uuid,
	"lead_time_s" integer,
	"snooze_s" integer,
	"max_snoozes" integer,
	"repeat_interval_s" integer,
	"max_repeats" integer,
	"quiet_hours" jsonb,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "notification_policy_subject_routine" UNIQUE NULLS NOT DISTINCT("subject_ref","routine_id")
);
--> statement-breakpoint
CREATE TABLE "app"."outbox" (
	"id" uuid PRIMARY KEY NOT NULL,
	"aggregate_kind" text NOT NULL,
	"aggregate_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"published_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "app"."routine" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"data_mode" text NOT NULL,
	"vehicle_ref" text,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"current_version" integer NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"proposal_ref" text,
	"proposal_version" integer,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "routine_data_mode" CHECK ("data_mode" in ('test', 'real')),
	CONSTRAINT "routine_kind" CHECK ("kind" in ('movement', 'state')),
	CONSTRAINT "routine_status" CHECK ("status" in ('active', 'inactive', 'deleted')),
	CONSTRAINT "routine_source" CHECK ("source" in ('proposal', 'manual')),
	CONSTRAINT "routine_current_version_positive" CHECK ("current_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "app"."routine_version" (
	"routine_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"target" jsonb NOT NULL,
	"schedule" jsonb NOT NULL,
	"conditions" jsonb,
	"action" jsonb NOT NULL,
	"approved_at" timestamp with time zone NOT NULL,
	"approved_from" text,
	"user_edited" boolean NOT NULL,
	"change_note" text,
	"command_ref" text NOT NULL,
	CONSTRAINT "routine_version_routine_id_version_pk" PRIMARY KEY("routine_id","version"),
	CONSTRAINT "routine_version_positive" CHECK ("version" >= 1),
	CONSTRAINT "routine_version_approved_from" CHECK ("approved_from" is null or "approved_from" in ('phone', 'car'))
);
--> statement-breakpoint
CREATE TABLE "app"."test_clock" (
	"subject_ref" text PRIMARY KEY NOT NULL,
	"mode" text NOT NULL,
	"fixed_at" timestamp with time zone,
	"offset_s" integer,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "test_clock_mode" CHECK ("mode" in ('fixed', 'offset')),
	CONSTRAINT "test_clock_value" CHECK (("mode" = 'fixed' and "fixed_at" is not null) or ("mode" = 'offset' and "offset_s" is not null))
);
--> statement-breakpoint
ALTER TABLE "app"."evaluation_log" ADD CONSTRAINT "evaluation_log_routine_id_routine_id_fk" FOREIGN KEY ("routine_id") REFERENCES "app"."routine"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."evaluation_log" ADD CONSTRAINT "evaluation_log_execution_id_execution_id_fk" FOREIGN KEY ("execution_id") REFERENCES "app"."execution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."execution" ADD CONSTRAINT "execution_routine_version_fk" FOREIGN KEY ("routine_id","routine_version") REFERENCES "app"."routine_version"("routine_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."execution_event" ADD CONSTRAINT "execution_event_execution_id_execution_id_fk" FOREIGN KEY ("execution_id") REFERENCES "app"."execution"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."notification_policy" ADD CONSTRAINT "notification_policy_routine_id_routine_id_fk" FOREIGN KEY ("routine_id") REFERENCES "app"."routine"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."routine_version" ADD CONSTRAINT "routine_version_routine_id_routine_id_fk" FOREIGN KEY ("routine_id") REFERENCES "app"."routine"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "evaluation_log_routine_evaluated" ON "app"."evaluation_log" USING btree ("routine_id","evaluated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "execution_open_routine_version_due" ON "app"."execution" USING btree ("routine_id","routine_version","due_at") WHERE "status" in ('planned', 'due', 'snoozed', 'requested', 'accepted', 'in_progress');--> statement-breakpoint
CREATE INDEX "execution_subject_due" ON "app"."execution" USING btree ("subject_ref","due_at");--> statement-breakpoint
CREATE INDEX "execution_status_due" ON "app"."execution" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "execution_event_execution_at" ON "app"."execution_event" USING btree ("execution_id","at");--> statement-breakpoint
CREATE INDEX "outbox_unpublished" ON "app"."outbox" USING btree ("created_at") WHERE "published_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "routine_subject_proposal" ON "app"."routine" USING btree ("subject_ref","proposal_ref") WHERE "proposal_ref" is not null;--> statement-breakpoint
CREATE INDEX "routine_subject_status" ON "app"."routine" USING btree ("subject_ref","status");