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
	CONSTRAINT "command_receipt_subject_command" UNIQUE("subject_ref","command_ref")
);
--> statement-breakpoint
CREATE TABLE "app"."delivery" (
	"id" uuid PRIMARY KEY NOT NULL,
	"presentation_request_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"status" text NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"detail" text,
	"receipt_forwarded_at" timestamp with time zone,
	CONSTRAINT "delivery_channel" CHECK ("channel" in ('screen', 'push', 'voice')),
	CONSTRAINT "delivery_status" CHECK ("status" in ('delivered', 'undelivered', 'seen', 'acted'))
);
--> statement-breakpoint
CREATE TABLE "app"."device" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"vehicle_ref" text,
	"data_mode" text NOT NULL,
	"device_ref" text NOT NULL,
	"kind" text NOT NULL,
	"last_seen_at" timestamp with time zone,
	"registered_at" timestamp with time zone NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "device_subject_device" UNIQUE("subject_ref","device_ref"),
	CONSTRAINT "device_data_mode" CHECK ("data_mode" in ('test', 'real')),
	CONSTRAINT "device_kind" CHECK ("kind" in ('phone', 'car'))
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
CREATE TABLE "app"."presentation_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"data_mode" text NOT NULL,
	"request_ref" text NOT NULL,
	"requester" text NOT NULL,
	"kind" text NOT NULL,
	"refs" jsonb NOT NULL,
	"content" jsonb NOT NULL,
	"target_policy" text NOT NULL,
	"expires_at" timestamp with time zone,
	"status" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	CONSTRAINT "presentation_request_requester_ref" UNIQUE("requester","request_ref"),
	CONSTRAINT "presentation_request_data_mode" CHECK ("data_mode" in ('test', 'real')),
	CONSTRAINT "presentation_request_requester" CHECK ("requester" in ('context', 'automation')),
	CONSTRAINT "presentation_request_kind" CHECK ("kind" in ('proposal', 'reminder', 'execution_confirm', 'execution_status', 'management_result')),
	CONSTRAINT "presentation_request_target_policy" CHECK ("target_policy" in ('phone', 'car', 'any')),
	CONSTRAINT "presentation_request_status" CHECK ("status" in ('pending', 'delivered', 'undelivered', 'expired'))
);
--> statement-breakpoint
CREATE TABLE "app"."user_response" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"device_ref" text,
	"delivery_id" uuid NOT NULL,
	"action" text NOT NULL,
	"payload" jsonb,
	"command_ref" text NOT NULL,
	"seen_version" text,
	"responded_at" timestamp with time zone NOT NULL,
	"forward_target" text NOT NULL,
	"forward_state" text NOT NULL,
	"forward_state_at" timestamp with time zone,
	CONSTRAINT "user_response_subject_command" UNIQUE("subject_ref","command_ref"),
	CONSTRAINT "user_response_action" CHECK ("action" in ('approve', 'approve_modified', 'reject', 'postpone', 'snooze', 'cancel', 'confirm_now', 'skip', 'visited', 'dismiss')),
	CONSTRAINT "user_response_forward_target" CHECK ("forward_target" in ('context', 'automation')),
	CONSTRAINT "user_response_forward_state" CHECK ("forward_state" in ('pending', 'succeeded', 'failed', 'conflict', 'unknown'))
);
--> statement-breakpoint
CREATE TABLE "app"."vehicle_action" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_ref" text NOT NULL,
	"vehicle_ref" text NOT NULL,
	"device_ref" text,
	"data_mode" text NOT NULL,
	"execution_ref" text NOT NULL,
	"routine_ref" text NOT NULL,
	"routine_version" integer NOT NULL,
	"action" jsonb NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"user_confirmation_ref" text,
	"status" text NOT NULL,
	"requested_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"last_report_at" timestamp with time zone,
	"created_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "vehicle_action_execution_attempt" UNIQUE("execution_ref","attempt"),
	CONSTRAINT "vehicle_action_data_mode" CHECK ("data_mode" in ('test', 'real')),
	CONSTRAINT "vehicle_action_status" CHECK ("status" in ('received', 'sent', 'accepted', 'in_progress', 'succeeded', 'failed', 'cancelled', 'unconfirmed')),
	CONSTRAINT "vehicle_action_attempt_non_negative" CHECK ("attempt" >= 0)
);
--> statement-breakpoint
CREATE TABLE "app"."vehicle_action_report" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vehicle_action_id" uuid NOT NULL,
	"status" text NOT NULL,
	"sdk_event" text,
	"error_detail" text,
	"observed_range" jsonb,
	"reported_at" timestamp with time zone,
	"received_at" timestamp with time zone NOT NULL,
	"forwarded_at" timestamp with time zone,
	CONSTRAINT "vehicle_action_report_status" CHECK ("status" in ('accepted', 'in_progress', 'succeeded', 'failed', 'cancelled')),
	CONSTRAINT "vehicle_action_report_sdk_event" CHECK ("sdk_event" is null or "sdk_event" in ('route_started', 'route_guiding', 'route_cancelled', 'destination_arrived'))
);
--> statement-breakpoint
ALTER TABLE "app"."delivery" ADD CONSTRAINT "delivery_presentation_request_id_presentation_request_id_fk" FOREIGN KEY ("presentation_request_id") REFERENCES "app"."presentation_request"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."delivery" ADD CONSTRAINT "delivery_device_id_device_id_fk" FOREIGN KEY ("device_id") REFERENCES "app"."device"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_response" ADD CONSTRAINT "user_response_delivery_id_delivery_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "app"."delivery"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."vehicle_action_report" ADD CONSTRAINT "vehicle_action_report_vehicle_action_id_vehicle_action_id_fk" FOREIGN KEY ("vehicle_action_id") REFERENCES "app"."vehicle_action"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_request" ON "app"."delivery" USING btree ("presentation_request_id");--> statement-breakpoint
CREATE INDEX "outbox_unpublished" ON "app"."outbox" USING btree ("created_at") WHERE "published_at" is null;--> statement-breakpoint
CREATE INDEX "presentation_request_subject_status" ON "app"."presentation_request" USING btree ("subject_ref","status");--> statement-breakpoint
CREATE INDEX "vehicle_action_vehicle_status" ON "app"."vehicle_action" USING btree ("vehicle_ref","status");--> statement-breakpoint
CREATE INDEX "vehicle_action_report_action_received" ON "app"."vehicle_action_report" USING btree ("vehicle_action_id","received_at");