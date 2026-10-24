// @vitest-environment node
/**
 * ENG-1380 (production, 16 and 18 Oct) — "create a highlight reel from this video: <X link>": the
 * request make_reel records is planned from the pasted video alone. Nothing is researched as news
 * (it was: "None of the stories could be researched with dated sources"); the hunt watches the clip.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/brand/brand-identity', () => ({ loadBrandIdentity: vi.fn(async () => null) }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => ({ outcome: 'created' })) }))
vi.mock('@/lib/usage/workspace-billing', () => ({
  chargeAgentTool: vi.fn(async (_s: unknown, input: { cents: number }) => ({ ok: true, charge: { status: 'ok', paidBy: 'a47', a47Reason: 'test_workspace', chargedTo: 'user-1', cents: input.cents, alreadyCharged: false, usageRef: 'dd:1' } })),
  refundWorkspaceCharge: vi.fn(async () => true),
}))

import { executeMakeStyledVideo } from '@/lib/agent/make-styled-video'
import { planStyledVideo } from '../styled-video-planner'

const X = 'https://x.com/cb_doge/status/2110915288296575280'
const MESSAGE = `create a highlight reel from this video: ${X}`

/** The chat turn and the one reel row, as make_reel writes it and the plan step claims and saves it. */
function service() {
  let reel: Record<string, unknown> | null = null
  const updates: Array<Record<string, unknown>> = []
  const client = {
    from: (table: string) => {
      let patch: Record<string, unknown> | null = null
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const name of ['select', 'eq', 'gte', 'order', 'limit', 'like', 'lt']) chain[name] = self
      chain.insert = (row: Record<string, unknown>) => {
        reel = { ...row, client_workspace_id: row.client_workspace_id ?? 'ws-1', requested_by: row.requested_by ?? 'user-1', cost_refs: [] }
        return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
      }
      chain.update = (p: Record<string, unknown>) => { patch = p; updates.push(p); return chain }
      chain.maybeSingle = async () => {
        if (table === 'agent_tasks') return { data: { message: MESSAGE, created_at: '2026-10-18T09:26:00Z' }, error: null }
        if (patch) return { data: patch.status === 'making' ? reel : { id: reel?.id }, error: null }
        return { data: null, error: null }
      }
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  } as never
  return { client, updates, reel: () => reel }
}

beforeEach(() => { process.env.CHAT_REELS_ENABLED = 'true'; process.env.STYLED_VIDEO_ENABLED = 'true' })
afterEach(() => { delete process.env.CHAT_REELS_ENABLED; delete process.env.STYLED_VIDEO_ENABLED })

/** What X says about the pasted post's video (ENG-1382: over 5 minutes is long). */
const xPost = (durationSeconds: number) => vi.fn(async () => ({ ok: true, video: { durationSeconds, authorHandle: '@cb_doge', text: 'Here’s the full Tesla Roadster unveiling event.' } })) as never

async function planned(durationSeconds: number) {
  const db = service()
  const made = await executeMakeStyledVideo(
    { story: "A highlight reel from the operator's linked X video", post_url: X, style: 'My Evolving style' },
    { workspaceId: 'ws-1', actorUserId: 'user-1' }, db.client, 'a47-effect-sha256:eng-1341', 'conv-1', 'task-1',
    { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) },
  )
  const reelId = (made.data as { reelId: string }).reelId
  const row = db.reel() as { styled: Record<string, unknown> }
  row.styled = { ...row.styled, styleRef: 'preset:clean' }
  const research = vi.fn()
  const dispatchHunt = vi.fn(async () => undefined)
  await planStyledVideo(db.client, reelId, { research: research as never, dispatchHunt, write: vi.fn() as never, xPost: xPost(durationSeconds), readPost: vi.fn(async () => 'Here’s the full Tesla Roadster unveiling event.') })
  return { research, dispatchHunt, reelId, saved: db.updates.at(-1) as { status: string; styled: Record<string, unknown> & { pastedUrls: string[]; plan: { status: string; pages: Array<Record<string, unknown>> } } } }
}

describe('ENG-1341 — a highlight reel of a pasted video is cut from its strongest moments', () => {
  it('a short X video: one reel page, its only source the video, the moments picked by the hunt; never researched', async () => {
    const { research, dispatchHunt, reelId, saved } = await planned(180)
    expect(research).not.toHaveBeenCalled()
    expect(dispatchHunt).toHaveBeenCalledWith(reelId)
    expect(saved.styled.moments).toMatchObject({ url: X, highlight: { maxSeconds: 60 }, postText: 'Here’s the full Tesla Roadster unveiling event.' })
    expect(saved.styled.plan.status).toBe('hunting')
    expect(saved.styled.plan.pages).toHaveLength(1)
    expect(saved.styled.plan.pages[0]).toMatchObject({ role: 'reel', kind: 'video', sources: [{ url: X, title: 'Here’s the full Tesla Roadster unveiling event.', source_name: '@cb_doge' }] })
  })
  it('a LONG X video (over 5 minutes) cannot be watched whole: its one best moment is cut, as before (ENG-1382)', async () => {
    const { saved } = await planned(1_200)
    expect(saved.styled.moments).toBeUndefined()
    expect(saved.styled.plan.pages).toHaveLength(1)
    expect(saved.styled.plan.pages[0]).toMatchObject({ role: 'reel', kind: 'video', sources: [] })
  })
})

describe('ENG-1380 — a pasted-video highlight request skips news research', () => {
  it('the X video is the footage and the story: one page handed to the hunt, research never called', async () => {
    const db = service()
    // What the model sent on 18 Oct.
    const made = await executeMakeStyledVideo(
      { story: "A highlight reel from the operator's linked X video", post_url: X, style: 'My Evolving style' },
      { workspaceId: 'ws-1', actorUserId: 'user-1' }, db.client, 'a47-effect-sha256:eng-1380', 'conv-1', 'task-1',
      { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) },
    )
    expect(made).toMatchObject({ success: true })
    const reelId = (made.data as { reelId: string }).reelId
    // The style is already picked, so the plan step goes straight to the video.
    const row = db.reel() as { styled: Record<string, unknown> }
    row.styled = { ...row.styled, styleRef: 'preset:clean' }

    const research = vi.fn(async () => ({ ok: false as const, error: 'could not verify a single reliable source' }))
    const dispatchHunt = vi.fn(async () => undefined)
    // ENG-1341 — a long X video (the 18 Oct event) keeps ENG-1382's one best moment.
    await planStyledVideo(db.client, reelId, { research: research as never, dispatchHunt, write: vi.fn() as never, xPost: xPost(1_200) })

    expect(research).not.toHaveBeenCalled()
    expect(dispatchHunt).toHaveBeenCalledWith(reelId)
    const saved = db.updates.at(-1) as { status: string; styled: { pastedUrls: string[]; plan: { status: string; pages: Array<{ kind: string; sources: unknown[] }> } } }
    expect(saved.status).toBe('queued')
    expect(saved.styled.pastedUrls).toEqual([X])
    expect(saved.styled.plan.status).toBe('hunting')
    expect(saved.styled.plan.pages).toHaveLength(1)
    expect(saved.styled.plan.pages[0]).toMatchObject({ kind: 'video', sources: [] })
  })
})
