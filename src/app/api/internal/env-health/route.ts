import { NextResponse } from 'next/server'

import { buildEnvHealth } from '@/lib/ops/env-health'
import { createServiceClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

/**
 * Which database is this deployment actually talking to? See `src/lib/ops/env-health.ts` for why
 * this is a probe rather than a settings review.
 *
 * Auth is the standing internal-ops pattern: Bearer `CRON_SECRET`, with the `!cronSecret` arm
 * load-bearing. Without it an UNSET secret interpolates to the literal `Bearer undefined`, which
 * anyone can send — and the environment most likely to be misconfigured is exactly the one where
 * this endpoint, which names the project a deployment is wired to, would become public.
 */
export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const report = await buildEnvHealth({
    env: process.env,
    async probeDatabase() {
      try {
        // Deliberately `head: true` with no rows returned: the question is whether this deployment's
        // credentials reach a database, not what is in it.
        const service = await createServiceClient()
        const { error } = await service
          .from('publishers')
          .select('id', { count: 'exact', head: true })
        return !error
      } catch {
        return false
      }
    },
  })

  return NextResponse.json(report, { headers: { 'cache-control': 'no-store' } })
}
