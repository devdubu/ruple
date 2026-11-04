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
ALTER TABLE "app"."evidence_ingest_event" ADD CONSTRAINT "evidence_ingest_event_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "app"."evidence"("id") ON DELETE no action ON UPDATE no action;