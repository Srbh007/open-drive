// Purpose: the only place that reads process.env; every variable is validated here (docs/architecture.md §11).
import { z } from "zod";

const envSchema = z.object({
  AUTH_SECRET: z.string().min(1),
  AUTH_GOOGLE_ID: z.string().min(1),
  AUTH_GOOGLE_SECRET: z.string().min(1),
  DATABASE_URL: z.string().url(),
  DATABASE_URL_DIRECT: z.string().url().optional(),
  ENCRYPTION_KEY: z.string().min(1),
  CRON_SECRET: z.string().min(16),
  // Comma-separated owner addresses (docs/spec-v3-access.md §7); compared lower-cased, server-side only.
  // Kept a string so SKIP_ENV_VALIDATION builds see the same type; parsed by isOwnerEmail() in src/server/owner.ts.
  OWNER_EMAILS: z
    .string()
    .default(() => process.env.OWNER_EMAIL ?? '')
    .refine((v) => {
      const list = v.split(",").map((e) => e.trim()).filter(Boolean);
      return list.length > 0 && list.every((e) => z.string().email().safeParse(e).success);
    }, "OWNER_EMAILS must be a comma-separated list of emails"),
  NEXT_PUBLIC_APP_URL: z.string().url(),
  // Optional public contact shown on /privacy and /terms (Google OAuth review asks for one).
  CONTACT_EMAIL: z.union([z.literal(""), z.string().email()]).optional(), // "" = not set (copied .env.example)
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
