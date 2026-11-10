import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ actor: vi.fn(), caps: vi.fn(), learn: vi.fn(), fail: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: async () => ({ tag: 'service' }) }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({ resolveWorkspaceActor: m.actor }))
vi.mock('@/lib/workspace/mc-capabilities', () => ({ getMcCapabilities: m.caps }))
vi.mock('../video-kit-learn-links', () => ({ learnReelKitFromLink: m.learn, failReelLearning: m.fail }))

import { learnReelLookStep } from '../learn-reel-look-steps'

const job = { styleId: 's1', workspaceId: 'ws', actorUserId: 'u1' }

beforeEach(() => {
  vi.resetAllMocks()
  m.actor.mockResolvedValue({ ok: true })
  m.caps.mockResolvedValue({ kind: 'none', workspaceIds: [] })
  m.learn.mockResolvedValue('ready')
})

describe('ENG-2018 — the learning step re-checks the person before the paid read', () => {
  it('reads the reel for a person still allowed in the brand', async () => {
    expect(await learnReelLookStep(job)).toBe('ready')
    expect(m.learn).toHaveBeenCalledWith({ tag: 'service' }, job)
  })

  it('refuses someone who lost access, or became an outside reviewer, without reading', async () => {
    m.actor.mockResolvedValueOnce({ ok: false, reason: 'not_authorized' })
    expect(await learnReelLookStep(job)).toBe('failed')
    m.caps.mockResolvedValueOnce({ kind: 'external', workspaceIds: ['ws'] })
    expect(await learnReelLookStep(job)).toBe('failed')
    expect(m.fail).toHaveBeenCalledTimes(2)
    expect(m.fail.mock.calls[0][2]).toMatch(/no longer have access/)
    expect(m.learn).not.toHaveBeenCalled()
  })

  it('treats a failed access lookup as a blip, never as a refusal', async () => {
    m.actor.mockResolvedValueOnce({ ok: false, reason: 'infra_error', error: 'timeout' })
    await expect(learnReelLookStep(job)).rejects.toThrow(/could not be checked/)
    m.caps.mockResolvedValueOnce({ kind: 'unknown', workspaceIds: [] })
    await expect(learnReelLookStep(job)).rejects.toThrow(/could not be checked/)
    expect(m.fail).not.toHaveBeenCalled()
    expect(m.learn).not.toHaveBeenCalled()
  })
})
