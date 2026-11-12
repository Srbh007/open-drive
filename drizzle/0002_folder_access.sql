CREATE TABLE "user_folder_access" (
	"user_id" uuid NOT NULL,
	"folder_id" uuid NOT NULL,
	"can_edit" boolean DEFAULT false NOT NULL,
	"granted_by" uuid,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_folder_access_user_id_folder_id_pk" PRIMARY KEY("user_id","folder_id")
);
--> statement-breakpoint
ALTER TABLE "user_folder_access" ADD CONSTRAINT "user_folder_access_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_folder_access" ADD CONSTRAINT "user_folder_access_folder_id_files_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_folder_access" ADD CONSTRAINT "user_folder_access_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_folder_access_folder_id_index" ON "user_folder_access" USING btree ("folder_id");--> statement-breakpoint
ALTER TABLE user_folder_access ENABLE ROW LEVEL SECURITY;
