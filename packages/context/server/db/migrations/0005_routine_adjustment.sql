ALTER TABLE "app"."outbox_event" DROP CONSTRAINT "outbox_event_event_type_check";--> statement-breakpoint
ALTER TABLE "app"."routine_proposal" DROP CONSTRAINT "routine_proposal_mode_kind_check";--> statement-breakpoint
ALTER TABLE "app"."outbox_event" ADD CONSTRAINT "outbox_event_event_type_check" CHECK ("event_type" IN ('routine_approval_requested', 'baseline_updated', 'routine_adjustment_requested'));--> statement-breakpoint
ALTER TABLE "app"."routine_proposal" ADD CONSTRAINT "routine_proposal_mode_kind_check" CHECK (("routine_kind" = 'commute') = ("mode" IN ('timed', 'confirm', 'adjust')));