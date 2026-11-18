/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-2149: once an owner agrees a chat brand's writing limits, a later voice change must keep them.
 * They move onto the draft at the moment it is approved, so limits agreed while it waited are kept too.
 */
const { constraintsToCarryForward, targetToCarryForward } = vi.hoisted(() => ({
  constraintsToCarryForward: vi.fn(),
  targetToCarryForward: vi.fn(),
}))
vi.mock('@/lib/clients/lens-writer-constraints', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/clients/lens-writer-constraints')>()),
  constraintsToCarryForward,
}))
vi.mock('@/lib/clients/lens-target-carry-forward', () => ({ targetToCarryForward }))

import { carryAgreedLimits, runBrandVoice, type BrandVoiceDeps } from '../brand-voice'

const AGREED = { writer_max_sentence_words: 18, writer_constraints_confirmed_at: '2026-11-19T00:00:00Z', writer_constraints_confirmed_by: 'owner-1' }

function db(draft: Record<string, unknown> | null, opts: { readError?: boolean } = {}) {
  const writes: Array<{ payload: unknown; eqs: Array<[string, unknown]> }> = []
  const client = {
    from: () => {
      const eqs: Array<[string, unknown]> = []
      let payload: unknown = null
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.update = (p: unknown) => { payload = p; return chain }
      chain.eq = (col: string, val: unknown) => {
        eqs.push([col, val])
        if (payload !== null && eqs.length === 2) { writes.push({ payload, eqs }); return Promise.resolve({ error: null }) }
        return chain
      }
      chain.maybeSingle = async () => (opts.readError ? { data: null, error: { message: 'down' } } : { data: draft, error: null })
      return chain
    },
  } as unknown as SupabaseClient
  return { client, writes }
}

beforeEach(() => {
  constraintsToCarryForward.mockReset().mockResolvedValue(AGREED)
  targetToCarryForward.mockReset().mockResolvedValue(600)
})

describe('carryAgreedLimits (ENG-2149)', () => {
  it('writes the limits and target agreed on the voice in use onto the draft being approved', async () => {
    const { client, writes } = db({ id: 'v-2', writer_constraints_confirmed_at: null, writer_target_article_words: null })
    await carryAgreedLimits(client, 'lens-1', 'v-2')
    expect(constraintsToCarryForward).toHaveBeenCalledWith(client, { lensId: 'lens-1', replacedVersion: null })
    expect(writes).toEqual([{ payload: { ...AGREED, writer_target_article_words: 600 }, eqs: [['id', 'v-2'], ['lens_id', 'lens-1']] }])
  })

  it("keeps a draft's own agreed limits, and its own target", async () => {
    const own = db({ id: 'v-2', writer_constraints_confirmed_at: '2026-11-19T01:00:00Z' })
    await carryAgreedLimits(own.client, 'lens-1', 'v-2')
    expect(own.writes).toEqual([])
    const ownTarget = db({ id: 'v-2', writer_constraints_confirmed_at: null, writer_target_article_words: 450 })
    await carryAgreedLimits(ownTarget.client, 'lens-1', 'v-2')
    expect(ownTarget.writes[0]?.payload).toEqual(AGREED)
  })

  it('writes nothing when nothing was agreed, and throws on a failed read', async () => {
    constraintsToCarryForward.mockResolvedValue({})
    targetToCarryForward.mockResolvedValue(null)
    const none = db({ id: 'v-2', writer_constraints_confirmed_at: null })
    await carryAgreedLimits(none.client, 'lens-1', 'v-2')
    expect(none.writes).toEqual([])
    await expect(carryAgreedLimits(db(null, { readError: true }).client, 'lens-1', 'v-2')).rejects.toThrow('down')
  })
})

describe('approving a live chat brand\'s redraft (ENG-2149)', () => {
  const VERSION = '44444444-4444-4444-8444-444444444444'
  function approveDb() {
    return {
      from: () => {
        const q: Record<string, unknown> = {}
        Object.assign(q, {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({ data: { lens_id: 'lens-1', method: 'chat', lenses: { client_workspace_id: 'ws-1', lens_type: 'master', archived_at: null } }, error: null }),
        })
        return q
      },
    } as unknown as SupabaseClient
  }
  function deps(status: string, over: Partial<BrandVoiceDeps> = {}): BrandVoiceDeps {
    return {
      resolveActor: vi.fn(async () => ({ ok: true, via: 'owner', workspace: { id: 'ws-1', name: 'Kettle & Co', onboarding_status: status, brand_kit_id: 'kit-1', origin: 'chat' } })) as never,
      missionControl: vi.fn(async () => false),
      isStaff: vi.fn(async () => false),
      carryLimits: vi.fn(async () => {}),
      approve: vi.fn(async () => ({ status: 'ok', definitiveVersionId: VERSION, definitiveAt: 'now', amName: 'A', unlock: 'already_unlocked' })) as never,
      regen: vi.fn(async () => ({ started: true })),
      notifyStaff: vi.fn(async () => {}),
      ...over,
    }
  }

  it('carries the agreed limits onto the draft before it becomes the voice', async () => {
    const d = deps('onboarded')
    const outcome = await runBrandVoice(approveDb(), 'owner-1', { workspaceId: 'ws-1', approveVersionId: VERSION }, d)
    expect(outcome.ok).toBe(true)
    expect(d.carryLimits).toHaveBeenCalledWith(expect.anything(), 'lens-1', VERSION)
    expect(vi.mocked(d.carryLimits!).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.approve!).mock.invocationCallOrder[0])
  })

  it('approves nothing when the limits could not be carried', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const d = deps('onboarded', { carryLimits: vi.fn(async () => { throw new Error('down') }) })
    expect(await runBrandVoice(approveDb(), 'owner-1', { workspaceId: 'ws-1', approveVersionId: VERSION }, d)).toMatchObject({ ok: false, isError: true })
    expect(d.approve).not.toHaveBeenCalled()
    quiet.mockRestore()
  })

  it('leaves a first voice alone: there is nothing agreed to carry', async () => {
    const d = deps('onboarding', { approve: vi.fn(async () => ({ status: 'ok', definitiveVersionId: VERSION, definitiveAt: 'now', amName: 'A', unlock: 'unlocked' })) as never })
    await runBrandVoice(approveDb(), 'owner-1', { workspaceId: 'ws-1', approveVersionId: VERSION }, d)
    expect(d.carryLimits).not.toHaveBeenCalled()
  })
})
