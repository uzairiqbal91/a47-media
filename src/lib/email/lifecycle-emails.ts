/**
 * ENG-2256 — three short emails to free users, signed by Andre:
 *
 *   welcome  day 0: welcome, with three ideas to try first
 *   nudge    day 2, only to people who have made nothing: "Your free usage is waiting"
 *   reset    when a week they used up resets: "Your free week is back"
 *
 * Why: there were no lifecycle emails, and only 8 of 117 real sign-ups were active on a second day
 * (ENG-2248). Who is due comes from claim_lifecycle_emails (migration 20261123_02), which claims
 * each email before it is sent, so nobody gets one twice.
 *
 * Off until Andre approves the wording: nothing is claimed or sent unless
 * LIFECYCLE_EMAILS_ENABLED=true. LIFECYCLE_EMAILS_NOT_BEFORE (ISO time) keeps the first run from
 * emailing people who signed up before the switch-on. No weekly dollar amounts (ENG-1637).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendTransactionalEmail } from '@/lib/email/transactional'
import { STARTER_IDEAS } from '@/lib/onboarding/starter-ideas'
import { PLANS_HREF } from '@/lib/billing/upgrade'

export type LifecycleEmailKind = 'welcome' | 'nudge' | 'reset'
export const LIFECYCLE_EMAIL_KINDS: readonly LifecycleEmailKind[] = ['welcome', 'nudge', 'reset']

/**
 * Used when LIFECYCLE_EMAILS_NOT_BEFORE is unset or not a valid time: nobody who signed up (or
 * whose week reset) before this gets an email. Set the variable to the switch-on time.
 * The welcome email's "a bit extra in your first week" relies on ENG-2254's $3 first week.
 */
const DEFAULT_NOT_BEFORE = '2026-11-23T00:00:00Z'

function appUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://a47media.com').replace(/\/+$/, '')
}

export function lifecycleEmailsEnabled(): boolean {
  return process.env.LIFECYCLE_EMAILS_ENABLED === 'true'
}

export function buildLifecycleEmail(kind: LifecycleEmailKind): { subject: string; text: string } {
  const home = `${appUrl()}/dashboard`
  const sign = ['Andre', 'Founder, A47 Media']
  if (kind === 'welcome') {
    const ideas = [STARTER_IDEAS.video[0], STARTER_IDEAS.video[1], STARTER_IDEAS.image[1]]
    return {
      subject: 'Welcome to A47: three ideas to try first',
      text: [
        'Hi,',
        '',
        "Welcome to A47 Media. I'm Andre, the founder. You get free usage every week, and a bit extra in your first week, so here are three things worth making first:",
        '',
        ...ideas.map((idea) => `- ${idea.prompt}`),
        '',
        `Paste one into the box on your home page and press Create: ${home}`,
        '',
        'If anything gets in the way, just reply to this email.',
        '',
        ...sign,
      ].join('\n'),
    }
  }
  if (kind === 'nudge') {
    const idea = STARTER_IDEAS.video[0]
    return {
      subject: 'Your free usage is waiting',
      text: [
        'Hi,',
        '',
        "You signed up for A47 Media a couple of days ago but haven't made anything yet. Your free usage is still there.",
        '',
        'Here is one idea that takes a minute:',
        `- ${idea.prompt}`,
        '',
        `Start here: ${home}`,
        '',
        'If something stopped you, reply and tell me. I read every answer.',
        '',
        ...sign,
      ].join('\n'),
    }
  }
  return {
    subject: 'Your free week is back',
    text: [
      'Hi,',
      '',
      'Your free usage on A47 Media has reset, so you can make new videos and images again.',
      '',
      `Pick up where you left off: ${home}`,
      '',
      `Want more each week? See plans: ${appUrl()}${PLANS_HREF}`,
      '',
      ...sign,
    ].join('\n'),
  }
}

async function emailFor(service: SupabaseClient, publisherId: string): Promise<string | null | undefined> {
  try {
    const { data, error } = await service.auth.admin.getUserById(publisherId)
    if (error) return undefined
    return data.user?.email ?? null
  } catch {
    return undefined
  }
}

/**
 * Claim and send up to `limit` emails of one kind. Returns how many were sent. Does nothing while
 * the emails are switched off.
 */
export async function sendLifecycleEmails(
  service: SupabaseClient,
  kind: LifecycleEmailKind,
  limit: number,
): Promise<number> {
  if (!lifecycleEmailsEnabled() || !process.env.RESEND_API_KEY) return 0
  const notBefore = lifecycleEmailsNotBefore()
  const { data, error } = await service.rpc('claim_lifecycle_emails', { p_kind: kind, p_limit: limit, p_not_before: notBefore })
  if (error) {
    console.error('[lifecycle-emails] claim failed:', kind, error.message)
    return 0
  }
  const rows = (Array.isArray(data) ? data : []) as Array<{ publisher_id: string; period_key: string }>
  const message = buildLifecycleEmail(kind)
  let sent = 0
  for (const row of rows) {
    const to = await emailFor(service, row.publisher_id)
    // The same key every time this email is tried for this person, so a send Resend already
    // accepted (then the call timed out) is not delivered twice when the claim is picked up again.
    const result = to
      ? await sendTransactionalEmail({ to, ...message, tag: `lifecycle-${kind}`, idempotencyKey: `lifecycle-${kind}-${row.publisher_id}-${row.period_key}` })
      : { sent: false, reason: to === null ? 'no-recipient' : 'lookup-failed' }
    const args = { p_publisher_id: row.publisher_id, p_kind: kind, p_period_key: row.period_key }
    if (result.sent) {
      sent += 1
      const { error: markError } = await service.rpc('mark_lifecycle_email_sent', args)
      if (markError) console.error('[lifecycle-emails] mark sent failed:', kind, markError.message)
      continue
    }
    // Nobody to email: keep the claim. An unknown outcome (a thrown call): keep the claim too; it is
    // retried after 30 minutes with the same key, never released and blindly resent.
    if (result.reason === 'no-recipient' || result.reason === 'exception') continue
    const { error: releaseError } = await service.rpc('release_lifecycle_email', args)
    if (releaseError) console.error('[lifecycle-emails] release failed:', kind, releaseError.message)
  }
  return sent
}

/** LIFECYCLE_EMAILS_NOT_BEFORE when it is a valid time; otherwise DEFAULT_NOT_BEFORE, said out loud. */
export function lifecycleEmailsNotBefore(): string {
  const value = process.env.LIFECYCLE_EMAILS_NOT_BEFORE
  if (!value) return DEFAULT_NOT_BEFORE
  if (Number.isFinite(Date.parse(value))) return new Date(value).toISOString()
  console.error('[lifecycle-emails] LIFECYCLE_EMAILS_NOT_BEFORE is not a valid time; using', DEFAULT_NOT_BEFORE)
  return DEFAULT_NOT_BEFORE
}
