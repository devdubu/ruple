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