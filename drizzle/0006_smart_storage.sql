-- OD-137 smart storage: Drive pool switch, custom (spread) folders, upload space reservations. RLS on, no policies.
CREATE TABLE "custom_folder_parts" (
	"custom_folder_id" uuid NOT NULL,
	"drive_account_id" uuid NOT NULL,
	"folder_id" uuid NOT NULL,
	CONSTRAINT "custom_folder_parts_custom_folder_id_drive_account_id_pk" PRIMARY KEY("custom_folder_id","drive_account_id")
);
--> statement-breakpoint
CREATE TABLE "custom_folders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"parent_id" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "upload_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"placement_id" uuid NOT NULL,
	"drive_account_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"bytes" bigint NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "drive_accounts" ADD COLUMN "in_pool" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "custom_folder_parts" ADD CONSTRAINT "custom_folder_parts_custom_folder_id_custom_folders_id_fk" FOREIGN KEY ("custom_folder_id") REFERENCES "public"."custom_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_folder_parts" ADD CONSTRAINT "custom_folder_parts_drive_account_id_drive_accounts_id_fk" FOREIGN KEY ("drive_account_id") REFERENCES "public"."drive_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_folder_parts" ADD CONSTRAINT "custom_folder_parts_folder_id_files_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_folders" ADD CONSTRAINT "custom_folders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_folders" ADD CONSTRAINT "custom_folders_parent_id_custom_folders_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."custom_folders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload_reservations" ADD CONSTRAINT "upload_reservations_drive_account_id_drive_accounts_id_fk" FOREIGN KEY ("drive_account_id") REFERENCES "public"."drive_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload_reservations" ADD CONSTRAINT "upload_reservations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "custom_folder_parts_folder_id_index" ON "custom_folder_parts" USING btree ("folder_id");--> statement-breakpoint
CREATE INDEX "custom_folders_created_by_parent_id_index" ON "custom_folders" USING btree ("created_by","parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "upload_reservations_placement_id_drive_account_id_index" ON "upload_reservations" USING btree ("placement_id","drive_account_id");--> statement-breakpoint
CREATE INDEX "upload_reservations_drive_account_id_expires_at_index" ON "upload_reservations" USING btree ("drive_account_id","expires_at");--> statement-breakpoint
ALTER TABLE "custom_folders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "custom_folder_parts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "upload_reservations" ENABLE ROW LEVEL SECURITY;
