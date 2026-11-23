/**
 * ENG-1420 — the ENG-1362 farm watch: the daily signup and video signals that would show the
 * free-credit farm coming back. Observe only: this reads and alerts, it never bans or limits anyone.
 *
 * The numbers come from `farm_watch_metrics()` (one SQL pass, last 24 hours, accounts created after
 * the ENG-1362 fix that are not banned). The thresholds are the ones the Claude scheduled task used.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

/** Urgent kind (emails and rings the bell, see `urgent-alerts.ts`). One static key: one row per incident. */
export const FARM_WATCH_ALERT = { kind: 'farm_watch', dedupeKey: 'farm_watch_daily' } as const
/** `?test=1` — same urgent kind, its own row, so a test never folds into a real incident. */
export const FARM_WATCH_TEST_ALERT = { kind: 'farm_watch', dedupeKey: 'farm_watch_test' } as const
/** The check itself failed. Panel only: "we did not look" is not "no farm". */
export const FARM_WATCH_PROBE_ALERT = { kind: 'farm_watch_probe', dedupeKey: 'farm_watch_probe_failed' } as const

export interface FarmWatchMetrics {
  signups_24h: number
  unknown_domain_signups_24h: number
  repeated_names_24h: Array<{ nm: string; n: number }> | null
  repeated_unknown_domains_24h: Array<{ dom: string; n: number }> | null
  gate_failures: number
  alias_signups_24h: number
  new_account_videos_24h: number
  h3_videos_24h_all: number
  reused_reference_files_24h: Array<{ f: string; accts: number }> | null
  banned_account_videos_24h: number
  /** ENG-2270: new free accounts (last 24 hours) that already spent usage, not counting event sign-ups. */
  new_free_spenders_24h: number
  /** ENG-2293: the same, for accounts that signed up through an event link (`/e/<event>`). */
  event_free_spenders_24h: number
  event_free_spenders_by_event_24h: Array<{ ev: string; n: number }> | null
}

/** ENG-2270: real new users who spend usage have been about one a day (Oct to Nov 2026). */
export const NEW_FREE_SPENDERS_ALERT = 10
/**
 * ENG-2293: event-link sign-ups that spend, counted apart so a real event day stays quiet (PIVOT,
 * 17 Nov 2026: 10). Anyone can open `/e/<any-name>`, so a farm hiding behind a made-up event still alerts.
 */
export const EVENT_FREE_SPENDERS_ALERT = 30

/** Each threshold and its line in the alert, in the order the alert lists them. */
const CONDITIONS: Array<{ fired: (m: FarmWatchMetrics) => boolean; describe: (m: FarmWatchMetrics) => string }> = [
  {
    fired: (m) => m.unknown_domain_signups_24h >= 10,
    describe: (m) => `${m.unknown_domain_signups_24h} signups from unknown email domains (alert at 10)`,
  },
  {
    fired: (m) => m.repeated_names_24h != null,
    describe: (m) => `same name on 3+ new accounts: ${list(m.repeated_names_24h, (r) => `${r.nm} ×${r.n}`)}`,
  },
  {
    fired: (m) => m.repeated_unknown_domains_24h != null,
    describe: (m) => `unknown domain on 3+ new accounts: ${list(m.repeated_unknown_domains_24h, (r) => `${r.dom} ×${r.n}`)}`,
  },
  {
    fired: (m) => m.gate_failures > 0,
    describe: (m) => `${m.gate_failures} new accounts on the free plan that fail the free-plan check`,
  },
  {
    fired: (m) => m.alias_signups_24h >= 3,
    describe: (m) => `${m.alias_signups_24h} signups reusing an existing inbox (email aliases, alert at 3)`,
  },
  {
    fired: (m) => m.new_account_videos_24h >= 20,
    describe: (m) => `${m.new_account_videos_24h} videos from new accounts (alert at 20)`,
  },
  {
    fired: (m) => m.reused_reference_files_24h != null,
    describe: (m) => `same reference file on 3+ new accounts: ${list(m.reused_reference_files_24h, (r) => `${r.f} (${r.accts} accounts)`)}`,
  },
  {
    // ENG-2270: a wave of Google sign-ups passes every domain signal; spending is what gives it away.
    fired: (m) => m.new_free_spenders_24h >= NEW_FREE_SPENDERS_ALERT,
    describe: (m) => `${m.new_free_spenders_24h} new free accounts already spending usage (alert at ${NEW_FREE_SPENDERS_ALERT})`,
  },
  {
    fired: (m) => m.event_free_spenders_24h >= EVENT_FREE_SPENDERS_ALERT,
    describe: (m) => `${m.event_free_spenders_24h} new free accounts from event links already spending usage (alert at ${EVENT_FREE_SPENDERS_ALERT}): ${list(m.event_free_spenders_by_event_24h, (r) => `${r.ev} ×${r.n}`)}`,
  },
  {
    fired: (m) => m.banned_account_videos_24h > 0,
    describe: (m) => `${m.banned_account_videos_24h} videos from banned farm accounts`,
  },
]

function list<T>(rows: T[] | null, label: (row: T) => string): string {
  return (rows ?? []).slice(0, 5).map(label).join(', ')
}

export function firedConditions(metrics: FarmWatchMetrics): string[] {
  return CONDITIONS.filter((condition) => condition.fired(metrics)).map((condition) => condition.describe(metrics))
}

export async function readFarmWatchMetrics(service: SupabaseClient): Promise<FarmWatchMetrics> {
  const { data, error } = await service.rpc('farm_watch_metrics')
  if (error) throw new Error(`farm watch read failed: ${error.message}`)
  const raw = (data ?? {}) as Record<string, unknown>
  const count = (key: keyof FarmWatchMetrics) => Number(raw[key] ?? 0)
  const rows = <T>(key: keyof FarmWatchMetrics) => (Array.isArray(raw[key]) ? (raw[key] as T[]) : null)
  return {
    signups_24h: count('signups_24h'),
    unknown_domain_signups_24h: count('unknown_domain_signups_24h'),
    repeated_names_24h: rows('repeated_names_24h'),
    repeated_unknown_domains_24h: rows('repeated_unknown_domains_24h'),
    gate_failures: count('gate_failures'),
    alias_signups_24h: count('alias_signups_24h'),
    new_account_videos_24h: count('new_account_videos_24h'),
    h3_videos_24h_all: count('h3_videos_24h_all'),
    reused_reference_files_24h: rows('reused_reference_files_24h'),
    banned_account_videos_24h: count('banned_account_videos_24h'),
    new_free_spenders_24h: count('new_free_spenders_24h'),
    event_free_spenders_24h: count('event_free_spenders_24h'),
    event_free_spenders_by_event_24h: rows('event_free_spenders_by_event_24h'),
  }
}

export function farmWatchMessage(fired: string[]): string {
  return `Possible ENG-1362 account farm in the last 24 hours: ${fired.join('; ')}. Nothing has been blocked.`
}
