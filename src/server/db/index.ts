// Purpose: one Drizzle client on the Supabase transaction pooler (postgres-js, no prepared statements).
import 'server-only';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { env } from '@/env';
import * as schema from './schema';

// prepare:false is required by Supabase's transaction pooler (port 6543); max 5 keeps
// each serverless instance well under the pooler's client limit.
const client = postgres(env.DATABASE_URL, { prepare: false, max: 5 });
export const db = drizzle(client, { schema });
export type Db = typeof db;
