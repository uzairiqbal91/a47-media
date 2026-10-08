/**
 * ENG-1148 — the Apify account (our Instagram / TikTok reader) hitting its monthly spending cap.
 *
 * 8 Oct 2026, 00:34 UTC: the cap ($29) was reached and every read failed with "Monthly usage hard
 * limit exceeded" — three clients' mornings read none of their watched accounts and a morning's
 * videos failed — and nothing said why: the card blamed the post, the note said "could not be read",
 * and the cause was found only in the Vercel logs. This names the cause once, in plain words, and
 * raises ONE staff alert per day (deduped on the provider and the UTC day) through `ops_alerts`.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { reportOpsAlert } from './report-ops-alert'
import { PROVIDER_QUOTA_KIND } from './report-provider-quota'

/** Apify's wording for an account-level spending or usage cap (HTTP 402 family). */
const APIFY_QUOTA_PATTERN = /monthly usage hard limit|usage hard limit exceeded|exceeded (?:your|the) (?:monthly )?usage|platform usage limit/i

export function isApifyQuotaError(detail: string | null | undefined): boolean {
  return Boolean(detail && APIFY_QUOTA_PATTERN.test(detail))
}

/** What a client reads: our reader is out of budget — nothing is wrong with their accounts or the post. */
export const APIFY_QUOTA_REASON = 'our Instagram reader has used up its monthly budget'

export async function reportApifyQuotaExhausted(service: SupabaseClient, detail: string, now = new Date()): Promise<void> {
  await reportOpsAlert(service, {
    kind: PROVIDER_QUOTA_KIND,
    dedupeKey: `apify:${now.toISOString().slice(0, 10)}`,
    message: 'Apify has hit its monthly spending cap: every Instagram and TikTok read (watch lists, morning videos) is failing until the cap is raised in Apify billing.',
    context: { provider: 'apify', detail: detail.slice(0, 300) },
  })
}
