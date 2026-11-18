/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cloneLinkable, setWorkspaceNarrator, stockNarratorAdmitted } from '../workspace-narrator'

/** One table read (maybeSingle) and the update payloads, per table. */
function fake(reads: Record<string, { data: unknown; error: { message: string } | null }>) {
  const updates: Array<{ table: string; payload: Record<string, unknown> }> = []
  const client = {
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      Object.assign(q, {
        select: () => q, eq: () => q, in: () => q,
        maybeSingle: async () => reads[table] ?? { data: null, error: null },
        update: (payload: Record<string, unknown>) => {
          updates.push({ table, payload })
          return { eq: async () => ({ error: null }) }
        },
      })
      return q
    },
  } as unknown as SupabaseClient
  return { client, updates }
}

describe('workspace narrator (ENG-2187)', () => {
  it('a stock voice keeps the rest of the video settings and unlinks the clone', async () => {
    const { client, updates } = fake({ brand_kits: { data: { video_config: { aspectRatio: '1:1', voiceSlug: 'old' } }, error: null } })
    await setWorkspaceNarrator(client, { brandKitId: 'kit-1', choice: { kind: 'stock', slug: 'cherry' } })
    expect(updates[0]?.payload).toMatchObject({ cloned_voice_id: null, video_config: { aspectRatio: '1:1', voiceSlug: 'cherry', voiceSource: 'voice_samples' } })
  })

  it('a clone clears the stock voice; the house narrator clears both', async () => {
    const clone = fake({ brand_kits: { data: { video_config: { voiceSlug: 'cherry' } }, error: null } })
    await setWorkspaceNarrator(clone.client, { brandKitId: 'kit-1', choice: { kind: 'clone', id: 'clone-1' } })
    expect(clone.updates[0]?.payload).toMatchObject({ cloned_voice_id: 'clone-1' })
    expect((clone.updates[0]?.payload.video_config as Record<string, unknown>).voiceSlug).toBeUndefined()
    const house = fake({ brand_kits: { data: null, error: null } })
    await setWorkspaceNarrator(house.client, { brandKitId: 'kit-1', choice: { kind: 'house' } })
    expect(house.updates[0]?.payload).toMatchObject({ cloned_voice_id: null })
    expect((house.updates[0]?.payload.video_config as Record<string, unknown>).voiceSlug).toBeUndefined()
  })

  it('a failed read of the settings writes nothing', async () => {
    const { client, updates } = fake({ brand_kits: { data: null, error: { message: 'down' } } })
    await expect(setWorkspaceNarrator(client, { brandKitId: 'kit-1', choice: { kind: 'house' } })).rejects.toThrow()
    expect(updates).toEqual([])
  })

  it('the gates: a known stock slug, and a ready clone the actor made or this workspace owns', async () => {
    expect(await stockNarratorAdmitted(fake({ voice_samples: { data: { slug: 'cherry' }, error: null } }).client, 'cherry')).toBe('ok')
    expect(await stockNarratorAdmitted(fake({}).client, 'nope')).toBe('unavailable')
    expect(await stockNarratorAdmitted(fake({ voice_samples: { data: null, error: { message: 'x' } } }).client, 'cherry')).toBe('error')
    const params = { cloneId: 'c', actorUserId: 'me', workspaceId: 'ws' }
    expect(await cloneLinkable(fake({ cloned_voices: { data: { publisher_id: 'me', client_workspace_id: null }, error: null } }).client, params)).toBe('ok')
    expect(await cloneLinkable(fake({ cloned_voices: { data: { publisher_id: 'other', client_workspace_id: 'ws' }, error: null } }).client, params)).toBe('ok')
    expect(await cloneLinkable(fake({ cloned_voices: { data: { publisher_id: 'other', client_workspace_id: 'ws-2' }, error: null } }).client, params)).toBe('unavailable')
    expect(await cloneLinkable(fake({}).client, params)).toBe('unavailable')
    expect(await cloneLinkable(fake({ cloned_voices: { data: null, error: { message: 'timeout' } } }).client, params)).toBe('error')
  })
})
