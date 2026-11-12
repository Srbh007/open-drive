// Purpose: the only place that reads process.env; every variable is validated here (docs/architecture.md §11).
import { z } from "zod";

const envSchema = z.object({
  AUTH_SECRET: z.string().min(1),
  AUTH_GOOGLE_ID: z.string().min(1),
  AUTH_GOOGLE_SECRET: z.string().min(1),
  DATABASE_URL: z.string().url(),
  DATABASE_URL_DIRECT: z.string().url().optional(),
  UPSTASH_REDIS_REST_URL: z.string().url(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1),
  ENCRYPTION_KEY: z.string().min(1),
  CRON_SECRET: z.string().min(16),
  OWNER_EMAIL: z.string().email(),
  NEXT_PUBLIC_APP_URL: z.string().url(),
  API_KEY_PEPPER: z.string().min(32),
  DOWNLOAD_SIGNING_KEY: z.string().min(32),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // Local demo only (pnpm demo): shows "Demo sign-in" on /login. Ignored unless NODE_ENV is development.
  DEMO_LOGIN: z.enum(["0", "1"]).default("0"),
  // Set by Vercel on every deployment; used only to keep demo sign-in impossible there.
  VERCEL: z.string().optional(),
});

type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  // CI builds and unit tests run without real secrets.
  if (process.env.SKIP_ENV_VALIDATION === "1") return process.env as unknown as Env; // values unchecked by design
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = Object.keys(parsed.error.flatten().fieldErrors).join(", ");
    throw new Error(`Invalid environment variables: ${missing}`);
  }
  return parsed.data;
}

export const env = loadEnv();
