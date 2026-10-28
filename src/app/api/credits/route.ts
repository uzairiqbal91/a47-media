import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getCreditsWithAutoInit } from '@/lib/workspace/init-credits'

/**
 * ENG-1142: the signed-in user's usage, in US cents.
 *
 * { plan, weeklyLimitCents, usedCents, resetsAt, extraCents, isStaff, emailVerified, freeUsageBlock, balance }
 * `emailVerified` (ENG-1142 (b)) tells the usage bar whether plan 'none' means "verify your email"
 * or "no active plan". `freeUsageBlock` (ENG-1417) says why there is no free usage, when the
 * free-plan gate is the reason.
 * `balance` is kept for older callers and equals `extraCents` (the extra-usage balance on the
 * `credits` row). Missing rows are created by `usage_summary` (0 extra usage; the weekly
 * allowance by email confirmation) — there is no free-credit grant.
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const usage = await getCreditsWithAutoInit(user.id, supabase, { emailVerified: Boolean(user.email_confirmed_at) })
    if (!usage) {
      return NextResponse.json({ error: 'Failed to fetch usage' }, { status: 500 })
    }

    return NextResponse.json({
      plan: usage.plan,
      weeklyLimitCents: usage.weeklyLimitCents,
      usedCents: usage.usedCents,
      resetsAt: usage.resetsAt,
      extraCents: usage.extraCents,
      isStaff: usage.isStaff,
      emailVerified: usage.emailVerified ?? null,
      freeUsageBlock: usage.freeUsageBlock ?? null,
      balance: usage.extraCents,
    })
  } catch (error) {
    console.error('[credits] Error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
