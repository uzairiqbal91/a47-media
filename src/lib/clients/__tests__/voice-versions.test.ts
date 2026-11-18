import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: vi.fn(),
  resolveApprovedLensVersion: vi.fn(),
}))

import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import { draftIsWaiting, readVoiceVersions } from '../voice-versions'

function client(current: { data: unknown; error: unknown }) {
  const calls: unknown[][] = []
  const q: Record<string, unknown> = {}
  for (const name of ['select', 'eq']) q[name] = (...args: unknown[]) => { calls.push([name, ...args]); return q }
  q.maybeSingle = async () => current
  return { client: { from: () => q } as unknown as SupabaseClient, calls }
}

beforeEach(() => {
  vi.mocked(findWorkspaceMasterLensId).mockResolvedValue({ ok: true, lensId: 'lens-1' })
  vi.mocked(resolveApprovedLensVersion).mockResolvedValue({
    outcome: 'definitive',
    version: { id: 'v-3', version_number: 3, is_definitive: true, lens_type: 'master', json_payload: { card_summary: { tone: 'warm' } } },
  })
})

describe('readVoiceVersions (ENG-2131)', () => {
  it('finds the lens once and reads the approved and current versions of it', async () => {
    const { client: c, calls } = client({ data: { id: 'v-4', version_number: 4, json_payload: { master_lens_md: '# x' } }, error: null })
    const versions = await readVoiceVersions(c, 'ws-1')
    expect(findWorkspaceMasterLensId).toHaveBeenCalledTimes(1)
    expect(calls).toContainEqual(['eq', 'lens_id', 'lens-1'])
    expect(versions).toEqual({
      lensId: 'lens-1',
      approved: { versionId: 'v-3', versionNumber: 3, jsonPayload: { card_summary: { tone: 'warm' } } },
      current: { versionId: 'v-4', versionNumber: 4, jsonPayload: { master_lens_md: '# x' } },
    })
    expect(draftIsWaiting(versions as never)).toBe(true)
  })

  it('no lens is null; a failed read is an error, never "no voice"', async () => {
    vi.mocked(findWorkspaceMasterLensId).mockResolvedValueOnce({ ok: true, lensId: null })
    await expect(readVoiceVersions(client({ data: null, error: null }).client, 'ws-1')).resolves.toBeNull()
    vi.mocked(findWorkspaceMasterLensId).mockResolvedValueOnce({ ok: false })
    await expect(readVoiceVersions(client({ data: null, error: null }).client, 'ws-1')).resolves.toBe('error')
    await expect(readVoiceVersions(client({ data: null, error: { message: 'down' } }).client, 'ws-1')).resolves.toBe('error')
  })

  it('no draft is waiting when the current version is the approved one', () => {
    const v = { versionId: 'v-3', versionNumber: 3, jsonPayload: {} }
    expect(draftIsWaiting({ lensId: 'l', approved: v, current: v })).toBe(false)
  })
})
