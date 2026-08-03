/**
 * Provider-quota exhaustion alerting into `ops_alerts` (plan U7, R18).
 *
 * ILMU PAYG is a PREPAID org-wide RM pool with no balance endpoint — the first
 * observable signal that it emptied is user generations failing with a billing
 * error. That failure hits EVERY user at once, so the alert dedupes on the
 * provider name: one staff-visible row incrementing `occurrence_count`, not one
 * row per failed user. Reuses {@link reportOpsAlert}'s dedupe + CAS-reopen.
 *
 * Best-effort like every reporter: never throws, never changes caller behavior.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { reportOpsAlert } from './report-ops-alert'

export const PROVIDER_QUOTA_KIND = 'provider_quota_exhausted'

export async function reportProviderQuotaExhausted(
  serviceClient: SupabaseClient,
  provider: string,
  detail: string,
): Promise<void> {
  await reportOpsAlert(serviceClient, {
    kind: PROVIDER_QUOTA_KIND,
    dedupeKey: provider,
    message: `${provider} cannot be billed — its prepaid balance may be empty. Voice generation is failing for all users.`,
    context: { provider, detail: detail.slice(0, 300) },
  })
}
