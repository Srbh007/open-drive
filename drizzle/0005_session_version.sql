-- Session version (review finding): raising it ends every older session of that account.
ALTER TABLE "users" ADD COLUMN "session_version" integer DEFAULT 0 NOT NULL;