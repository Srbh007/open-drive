// Purpose: run follow-up work (change events, audit rows) after the response is sent, so a rename or new folder
// answers as soon as Google and the index row are done (perf). Outside a request it simply runs now.
import 'server-only'
import { after } from 'next/server'
import { log } from '@/server/log'

/**
 * Inside a request: schedules `work` with Next's after() and returns at once. Outside one (cron helpers, scripts,
 * tests) after() throws, so the work runs inline and is awaited — results are never silently dropped.
 */
export async function deferWork(label: string, work: () => Promise<unknown>): Promise<void> {
  try {
    after(() => work().catch((err) => log.error('Deferred work failed', { label, err: err instanceof Error ? err.message : String(err) })))
  } catch {
    await work()
  }
}
