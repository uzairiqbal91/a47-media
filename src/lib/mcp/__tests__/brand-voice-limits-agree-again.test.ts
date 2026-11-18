/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-2149 (Andre, 19 Nov): agreeing a chat brand's writing limits no longer locks its voice, and a voice
 * change does not carry the limits: the owner is warned before approving and asked after it to agree them
 * again. The article-length target, a measured fact, moves to every new draft.
 */
const { upsertLensForType, insertLensVersion, targetToCarryForward } = vi.hoisted(() => ({
  upsertLensForType: vi.fn(),
  insertLensVersion: vi.fn(),
  targetToCarryForward: vi.fn(),
}))
vi.mock('@/lib/clients/lens-persistence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/clients/lens-persistence')>()),
  upsertLensForType,
  insertLensVersion,
}))
vi.mock('@/lib/clients/lens-target-carry-forward', () => ({ targetToCarryForward }))

import { LIMITS_AGREE_AGAIN, limitsNeedAgreeingAgain, runBrandVoice, saveDraftLens, type BrandVoiceDeps } from '../brand-voice'

const VERSION = '44444444-4444-4444-8444-444444444444'

beforeEach(() => {
  upsertLensForType.mockReset().mockResolvedValue({ lensId: 'lens-1' })
  insertLensVersion.mockReset().mockResolvedValue({ versionId: 'v-2', versionNumber: 2, jsonPayload: {} })
  targetToCarryForward.mockReset().mockResolvedValue(null)
})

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

function deps(status: string, again: boolean, over: Partial<BrandVoiceDeps> = {}): BrandVoiceDeps {
  return {
    resolveActor: vi.fn(async () => ({ ok: true, via: 'owner', workspace: { id: 'ws-1', name: 'Kettle & Co', onboarding_status: status, brand_kit_id: 'kit-1', origin: 'chat' } })) as never,
    missionControl: vi.fn(async () => false),
    isStaff: vi.fn(async () => false),
    limitsAgain: vi.fn(async () => again),
    approve: vi.fn(async () => ({ status: 'ok', definitiveVersionId: VERSION, definitiveAt: 'now', amName: 'A', unlock: 'already_unlocked' })) as never,
    regen: vi.fn(async () => ({ started: true })),
    notifyStaff: vi.fn(async () => {}),
    ...over,
  }
}

describe('a chat voice change and its agreed writing limits (ENG-2149)', () => {
  it('asks to agree the limits again after the new voice is approved, and again on a retried approval', async () => {
    const outcome = await runBrandVoice(approveDb(), 'owner-1', { workspaceId: 'ws-1', approveVersionId: VERSION }, deps('onboarded', true))
    expect(outcome.text).toContain('voice is updated')
    expect(outcome.text.endsWith(LIMITS_AGREE_AGAIN)).toBe(true)
    const retried = await runBrandVoice(approveDb(), 'owner-1', { workspaceId: 'ws-1', approveVersionId: VERSION }, deps('onboarded', true, {
      approve: vi.fn(async () => ({ status: 'already_definitive', definitiveVersionId: VERSION, amName: 'A' })) as never,
    }))
    expect(retried.text).toMatch(/already .* voice\. Nothing was changed\./)
    expect(retried.text.endsWith(LIMITS_AGREE_AGAIN)).toBe(true)
  })

  it('says nothing about limits when none need agreeing, when refused, or for a first voice', async () => {
    expect((await runBrandVoice(approveDb(), 'owner-1', { workspaceId: 'ws-1', approveVersionId: VERSION }, deps('onboarded', false))).text).not.toContain('writing limits')
    const refused = deps('onboarded', true, { approve: vi.fn(async () => ({ status: 'no_am' })) as never })
    expect((await runBrandVoice(approveDb(), 'staff-1', { workspaceId: 'ws-1', approveVersionId: VERSION }, refused)).text).not.toContain('writing limits')
    const first = deps('onboarding', true, { approve: vi.fn(async () => ({ status: 'ok', definitiveVersionId: VERSION, definitiveAt: 'now', amName: 'A', unlock: 'unlocked' })) as never })
    expect((await runBrandVoice(approveDb(), 'owner-1', { workspaceId: 'ws-1', approveVersionId: VERSION }, first)).text).not.toContain('writing limits')
    expect(first.limitsAgain).not.toHaveBeenCalled()
  })
})

describe('limitsNeedAgreeingAgain (ENG-2149)', () => {
  const rowsDb = (rows: unknown[] | null, error: { message: string } | null = null) => ({
    from: () => ({ select: () => ({ eq: async () => ({ data: rows, error }) }) }),
  }) as unknown as SupabaseClient

  it('is true only when the voice in force has none agreed but an earlier version did', async () => {
    expect(await limitsNeedAgreeingAgain(rowsDb([{ is_definitive: true, writer_constraints_confirmed_at: null }, { is_definitive: false, writer_constraints_confirmed_at: '2026-11-19' }]), 'lens-1')).toBe(true)
    expect(await limitsNeedAgreeingAgain(rowsDb([{ is_definitive: true, writer_constraints_confirmed_at: '2026-11-19' }]), 'lens-1')).toBe(false)
    expect(await limitsNeedAgreeingAgain(rowsDb([{ is_definitive: true, writer_constraints_confirmed_at: null }]), 'lens-1')).toBe(false)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await limitsNeedAgreeingAgain(rowsDb(null, { message: 'down' }), 'lens-1')).toBe(false)
    expect(quiet).toHaveBeenCalled()
    quiet.mockRestore()
  })
})

describe('saveDraftLens carries the article-length target (ENG-2149)', () => {
  const input = { workspaceId: 'ws-1', name: 'Kettle & Co', publisherId: 'user-1', payload: { master_lens_md: '## Voice' } }

  it('moves the target onto every new draft, and nothing else', async () => {
    targetToCarryForward.mockResolvedValue(198)
    await saveDraftLens({} as SupabaseClient, input)
    expect(insertLensVersion.mock.calls[0]?.[1]).toMatchObject({ columns: { writer_target_article_words: 198 } })
    insertLensVersion.mockClear()
    targetToCarryForward.mockResolvedValue(null)
    await saveDraftLens({} as SupabaseClient, input)
    expect(insertLensVersion.mock.calls[0]?.[1]).not.toHaveProperty('columns')
  })
})
