CREATE TYPE "public"."link_kind" AS ENUM('edit', 'view', 'image', 'raw');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('viewer', 'editor', 'admin', 'owner');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('pending', 'approved', 'suspended');--> statement-breakpoint
CREATE TABLE "annotations" (
	"file_id" uuid PRIMARY KEY NOT NULL,
	"caption" text,
	"description" text,
	"tags" text[] DEFAULT '{}' NOT NULL,
	"favorite" boolean DEFAULT false NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"secret_hash" text NOT NULL,
	"scopes" text[] NOT NULL,
	"folder_ids" uuid[] NOT NULL,
	"rate_limit_per_min" integer DEFAULT 120 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "api_request_log" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"api_key_id" uuid NOT NULL,
	"method" text NOT NULL,
	"route" text NOT NULL,
	"status" integer NOT NULL,
	"duration_ms" integer NOT NULL,
	"ip" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid,
	"link_slug" text,
	"action" text NOT NULL,
	"target" text,
	"ip" text
);
--> statement-breakpoint
CREATE TABLE "drive_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"google_sub" text NOT NULL,
	"email" text NOT NULL,
	"label" text NOT NULL,
	"color" text NOT NULL,
	"root_folder_id" text NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"quota_used" bigint DEFAULT 0 NOT NULL,
	"quota_total" bigint,
	"status" text DEFAULT 'active' NOT NULL,
	"last_synced_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drive_watch_channels" (
	"drive_account_id" uuid PRIMARY KEY NOT NULL,
	"channel_id" text NOT NULL,
	"resource_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "file_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"drive_account_id" uuid NOT NULL,
	"file_id" uuid,
	"provider_file_id" text NOT NULL,
	"parent_provider_id" text,
	"type" text NOT NULL,
	"scope_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"prev_scope_ids" uuid[],
	"data" jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"drive_account_id" uuid NOT NULL,
	"provider_file_id" text NOT NULL,
	"parent_provider_id" text,
	"name" text NOT NULL,
	"title" text,
	"mime_type" text NOT NULL,
	"is_folder" boolean DEFAULT false NOT NULL,
	"size" bigint DEFAULT 0 NOT NULL,
	"has_thumbnail" boolean DEFAULT false NOT NULL,
	"web_view_link" text,
	"width" integer,
	"height" integer,
	"duration_ms" integer,
	"modified_at" timestamp with time zone,
	"version" text,
	"trashed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone,
	"checksum_sha256" text,
	"checksum_md5" text,
	"description" text,
	"post_id" text
);
--> statement-breakpoint
CREATE TABLE "links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"kind" "link_kind" NOT NULL,
	"file_id" uuid NOT NULL,
	"created_by" uuid,
	"password_hash" text,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"views" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_state" (
	"drive_account_id" uuid PRIMARY KEY NOT NULL,
	"page_token" text,
	"scan_page_token" text,
	"status" text DEFAULT 'initial' NOT NULL,
	"error" text,
	"locked_until" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "upload_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"drive_account_id" uuid NOT NULL,
	"folder_id" uuid,
	"parent_provider_id" text NOT NULL,
	"name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"received_bytes" bigint DEFAULT 0 NOT NULL,
	"session_url_enc" text NOT NULL,
	"state" text DEFAULT 'open' NOT NULL,
	"file_id" uuid,
	"created_by_user" uuid,
	"created_by_key" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_drive_access" (
	"user_id" uuid NOT NULL,
	"drive_account_id" uuid NOT NULL,
	"can_edit" boolean DEFAULT false NOT NULL,
	CONSTRAINT "user_drive_access_user_id_drive_account_id_pk" PRIMARY KEY("user_id","drive_account_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"google_sub" text NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"image" text,
	"status" "user_status" DEFAULT 'pending' NOT NULL,
	"role" "user_role" DEFAULT 'viewer' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"webhook_id" uuid NOT NULL,
	"event_id" bigint,
	"payload" jsonb NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_status" integer,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"delivered_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "webhooks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url" text NOT NULL,
	"secret_enc" text NOT NULL,
	"events" text[] NOT NULL,
	"folder_id" uuid NOT NULL,
	"created_by_user" uuid,
	"created_by_key" uuid,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotations_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "annotations" ADD CONSTRAINT "annotations_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_request_log" ADD CONSTRAINT "api_request_log_api_key_id_api_keys_id_fk" FOREIGN KEY ("api_key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_accounts" ADD CONSTRAINT "drive_accounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "drive_watch_channels" ADD CONSTRAINT "drive_watch_channels_drive_account_id_drive_accounts_id_fk" FOREIGN KEY ("drive_account_id") REFERENCES "public"."drive_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_events" ADD CONSTRAINT "file_events_drive_account_id_drive_accounts_id_fk" FOREIGN KEY ("drive_account_id") REFERENCES "public"."drive_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_events" ADD CONSTRAINT "file_events_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_drive_account_id_drive_accounts_id_fk" FOREIGN KEY ("drive_account_id") REFERENCES "public"."drive_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "links" ADD CONSTRAINT "links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_state" ADD CONSTRAINT "sync_state_drive_account_id_drive_accounts_id_fk" FOREIGN KEY ("drive_account_id") REFERENCES "public"."drive_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_drive_account_id_drive_accounts_id_fk" FOREIGN KEY ("drive_account_id") REFERENCES "public"."drive_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_folder_id_files_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_created_by_user_users_id_fk" FOREIGN KEY ("created_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload_sessions" ADD CONSTRAINT "upload_sessions_created_by_key_api_keys_id_fk" FOREIGN KEY ("created_by_key") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_drive_access" ADD CONSTRAINT "user_drive_access_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_drive_access" ADD CONSTRAINT "user_drive_access_drive_account_id_drive_accounts_id_fk" FOREIGN KEY ("drive_account_id") REFERENCES "public"."drive_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_webhook_id_webhooks_id_fk" FOREIGN KEY ("webhook_id") REFERENCES "public"."webhooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_event_id_file_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."file_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhooks" ADD CONSTRAINT "webhooks_folder_id_files_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhooks" ADD CONSTRAINT "webhooks_created_by_user_users_id_fk" FOREIGN KEY ("created_by_user") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhooks" ADD CONSTRAINT "webhooks_created_by_key_api_keys_id_fk" FOREIGN KEY ("created_by_key") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_prefix_index" ON "api_keys" USING btree ("prefix");--> statement-breakpoint
CREATE INDEX "api_keys_created_at_index" ON "api_keys" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "api_request_log_api_key_id_at_index" ON "api_request_log" USING btree ("api_key_id","at");--> statement-breakpoint
CREATE INDEX "api_request_log_at_index" ON "api_request_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_at_index" ON "audit_log" USING btree ("at");--> statement-breakpoint
CREATE INDEX "audit_log_action_index" ON "audit_log" USING btree ("action");--> statement-breakpoint
CREATE UNIQUE INDEX "drive_accounts_google_sub_index" ON "drive_accounts" USING btree ("google_sub");--> statement-breakpoint
CREATE UNIQUE INDEX "drive_watch_channels_channel_id_index" ON "drive_watch_channels" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "drive_watch_channels_expires_at_index" ON "drive_watch_channels" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "file_events_drive_account_id_id_index" ON "file_events" USING btree ("drive_account_id","id");--> statement-breakpoint
CREATE INDEX "file_events_at_index" ON "file_events" USING btree ("at");--> statement-breakpoint
CREATE INDEX "file_events_scope_idx" ON "file_events" USING gin ("scope_ids");--> statement-breakpoint
CREATE INDEX "file_events_prev_scope_idx" ON "file_events" USING gin ("prev_scope_ids");--> statement-breakpoint
CREATE UNIQUE INDEX "files_drive_account_id_provider_file_id_index" ON "files" USING btree ("drive_account_id","provider_file_id");--> statement-breakpoint
CREATE INDEX "files_drive_account_id_parent_provider_id_trashed_index" ON "files" USING btree ("drive_account_id","parent_provider_id","trashed");--> statement-breakpoint
CREATE INDEX "files_browse_idx" ON "files" USING btree ("drive_account_id","parent_provider_id","is_folder","name");--> statement-breakpoint
CREATE INDEX "files_modified_at_index" ON "files" USING btree ("modified_at");--> statement-breakpoint
CREATE INDEX "files_post_id_idx" ON "files" USING btree ("post_id") WHERE "files"."post_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "links_slug_index" ON "links" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "links_file_id_kind_index" ON "links" USING btree ("file_id","kind");--> statement-breakpoint
CREATE INDEX "upload_sessions_state_expires_at_index" ON "upload_sessions" USING btree ("state","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_google_sub_index" ON "users" USING btree ("google_sub");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_index" ON "users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "users_status_index" ON "users" USING btree ("status");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_due_idx" ON "webhook_deliveries" USING btree ("next_attempt_at") WHERE "webhook_deliveries"."state" = 'pending';--> statement-breakpoint
CREATE INDEX "webhook_deliveries_webhook_id_created_at_index" ON "webhook_deliveries" USING btree ("webhook_id","created_at");--> statement-breakpoint
CREATE INDEX "webhooks_active_folder_id_index" ON "webhooks" USING btree ("active","folder_id");