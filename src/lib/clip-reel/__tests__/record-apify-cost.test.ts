import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const reportOpsAlertMock = vi.fn(async () => ({ outcome: 'inserted' }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: (...a: unknown[]) => reportOpsAlertMock(...(a as [])) }))

import { recordApifyCost } from '../fetch-instagram-clip'

function sink() {
  const insert = vi.fn(async () => ({ error: null }))
  const service = { from: vi.fn(() => ({ insert })) } as unknown as SupabaseClient
  return { sink: { service, workspaceId: 'ws-1', actorUserId: null }, insert }
}

describe('recordApifyCost — ENG-1041 a billed run is never silently unrecorded', () => {
  it('a run with a cost is written to the ledger under its Apify run id', async () => {
    const { sink: s, insert } = sink()
    await recordApifyCost(s, { runId: 'run-1', costUsd: 0.0033 }, 'tiktok_post_fetch')
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ provider: 'apify', external_id: 'run-1', cost_usd: 0.0033 }))
    expect(reportOpsAlertMock).not.toHaveBeenCalled()
  })

  it('a run whose cost could not be read raises a deduplicated staff alert instead of writing $0', async () => {
    const { sink: s, insert } = sink()
    await recordApifyCost(s, { runId: 'run-2', costUsd: null }, 'tiktok_post_fetch')
    expect(insert).not.toHaveBeenCalled()
    expect(reportOpsAlertMock).toHaveBeenCalledWith(s.service, expect.objectContaining({ kind: 'apify_cost_unrecorded', dedupeKey: 'run-2' }))
  })
})
