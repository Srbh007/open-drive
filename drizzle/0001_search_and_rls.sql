-- Trigram search on names/titles, and RLS on every table so Supabase's anon/authenticated
-- API roles can read nothing. The app connects as the postgres role, which bypasses RLS.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS files_name_title_trgm_idx ON files USING GIN (lower(coalesce(title, name)) gin_trgm_ops);--> statement-breakpoint
ALTER TABLE users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE drive_accounts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE user_drive_access ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE files ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE annotations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE links ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE sync_state ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE settings ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE api_request_log ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE file_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE webhooks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE webhook_deliveries ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE upload_sessions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE drive_watch_channels ENABLE ROW LEVEL SECURITY;
