/**
 * ENG-298 U4 / AE9 — the refusal log, driven end-to-end on the one surface that is reachable
 * without an HTTP harness: the agent's `publish_content`.
 *
 * The structural sweep in `__tests__/lib/content/publish-refusals.test.ts` proves every surface
 * calls the writer. This proves the call actually produces ONE row of the right shape when a real
 * gate refuses, and NO row when nothing does.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const checkClaimsMock = vi.fn()
vi.mock('@/lib/content/claim-check', async () => {
  const actual = await vi.importActual<typeof import('@/lib/content/claim-check')>('@/lib/content/claim-check')
  return { ...actual, checkClaims: (...args: unknown[]) => checkClaimsMock(...args) }
})

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async (workspaceId: string, actorUserId: string) => ({
    ok: true,
    workspaceId,
    actorUserId,
    via: 'owner',
    workspace: { id: workspaceId, created_by: actorUserId },
    client: makeClient.current,
  })),
}))

import { executeAgentTool } from '@/lib/agent/agent-tools'

const USER_ID = 'user-298'
const WORKSPACE_ID = 'ws-298'
const OUTPUT_ID = 'co-298'

type Output = Record<string, unknown>

const inserts: { table: string; row: Record<string, unknown> }[] = []

function makeClient(output: Output | null) {
  const client = {
    from(table: string) {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      chain.select = self
      chain.eq = self
      chain.or = self
      chain.single = () =>
        table === 'client_workspaces'
          ? Promise.resolve({ data: { agent_config: { enabledTools: ['publish_content'] } }, error: null })
          : table === 'content_outputs'
            ? Promise.resolve({ data: output, error: null })
            : Promise.resolve({ data: null, error: null })
      chain.maybeSingle = () =>
        table === 'content_outputs'
          ? Promise.resolve({ data: { run_id: 'run-1', runs: { news_id: 'news-298' } }, error: null })
          : Promise.resolve({ data: null, error: null })
      chain.insert = (row: Record<string, unknown>) => {
        inserts.push({ table, row })
        return Promise.resolve({ error: null })
      }
      return chain
    },
  } as unknown as SupabaseClient
  makeClient.current = client
  return client
}
makeClient.current = null as unknown as SupabaseClient

const FACTUAL_NO_SOURCES: Output = {
  id: OUTPUT_ID,
  review_status: 'approved',
  client_workspace_id: WORKSPACE_ID,
  content: { content: { body: 'A body long enough to resolve as an article body.' } },
  sources: [],
  research_derived: true,
  content_class: 'factual',
  created_at: new Date().toISOString(),
}

const FACTUAL_WITH_SOURCES: Output = {
  ...FACTUAL_NO_SOURCES,
  sources: [{ url: 'https://reuters.com/story', excerpt: 'evidence', excerpt_v: 2 }],
}

async function publish(output: Output) {
  return executeAgentTool(
    'publish_content',
    { content_output_id: OUTPUT_ID, platforms: ['linkedin'] },
    WORKSPACE_ID,
    USER_ID,
    makeClient(output),
  )
}

const refusalRows = () => inserts.filter((i) => i.table === 'publish_refusals')

describe('AE9 — a publish-gate refusal leaves exactly one queryable row', () => {
  beforeEach(() => {
    inserts.length = 0
    checkClaimsMock.mockReset()
    checkClaimsMock.mockResolvedValue({ ok: true })
  })

  it('a sources-gate refusal writes one row with gate = sources', async () => {
    const result = await publish(FACTUAL_NO_SOURCES)

    expect(result.success).toBe(false)
    expect(refusalRows()).toHaveLength(1)
    expect(refusalRows()[0].row).toMatchObject({
      surface: 'agent_publish_content',
      gate: 'sources',
      content_output_id: OUTPUT_ID,
      workspace_id: WORKSPACE_ID,
      content_class: 'factual',
      news_id: 'news-298',
    })
    // The reason stored is the reason returned — the log is the diagnosis, not a category.
    expect(refusalRows()[0].row.reason).toBe(result.error)
  })

  it('a claim-check refusal writes one row with gate = claim_check', async () => {
    checkClaimsMock.mockResolvedValue({
      ok: false,
      reason: 'the piece attributes a claim to the wrong outlet',
      overridable: true,
    })

    const result = await publish(FACTUAL_WITH_SOURCES)

    expect(result.success).toBe(false)
    expect(refusalRows()).toHaveLength(1)
    expect(refusalRows()[0].row).toMatchObject({
      surface: 'agent_publish_content',
      gate: 'claim_check',
      reason: 'the piece attributes a claim to the wrong outlet',
    })
  })

  it('ENG-2490 — a draft is turned away before any refusal row and before the paid judge runs', async () => {
    const result = await publish({ ...FACTUAL_WITH_SOURCES, review_status: 'draft' })

    expect(result).toMatchObject({ success: false, error: 'Content must be approved before publishing' })
    expect(checkClaimsMock).not.toHaveBeenCalled()
    expect(refusalRows()).toEqual([])
  })

  it('ENG-2490 — a draft with no sources is told to get approved, and writes no sources row', async () => {
    const result = await publish({ ...FACTUAL_NO_SOURCES, review_status: 'pending_review' })

    expect(result.error).toBe('Content must be approved before publishing')
    expect(refusalRows()).toEqual([])
  })

  it('a publish that clears both gates writes nothing', async () => {
    // The stub client cannot carry the publish all the way to a queued post, so this call still
    // ends unhappily — but it ends PAST both gates, and the log is about gates. A row here would
    // mean a refusal was recorded for a piece nothing refused, which is what makes the R6 rate a
    // number rather than a guess.
    await publish(FACTUAL_WITH_SOURCES)
    expect(checkClaimsMock).toHaveBeenCalledTimes(1)
    expect(refusalRows()).toEqual([])
  })

  it('a failing log write leaves the refusal itself untouched', async () => {
    const client = makeClient(FACTUAL_NO_SOURCES) as unknown as {
      from: (table: string) => Record<string, unknown>
    }
    const original = client.from.bind(client)
    client.from = (table: string) => {
      const chain = original(table)
      if (table === 'publish_refusals') {
        chain.insert = () => {
          throw new Error('log table missing')
        }
      }
      return chain
    }

    const result = await executeAgentTool(
      'publish_content',
      { content_output_id: OUTPUT_ID, platforms: ['linkedin'] },
      WORKSPACE_ID,
      USER_ID,
      client as unknown as SupabaseClient,
    )

    // Same refusal, same message. The measurement failed; the gate did not.
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/no sources attached/)
    expect(refusalRows()).toEqual([])
  })
})
