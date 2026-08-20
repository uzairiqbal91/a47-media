/**
 * Live probe against xyz-2. Not part of CI.
 *
 *   LIVE_NAP_PROBE=1 npx vitest run src/lib/chat-preferences/probe.live.test.ts
 */
import { describe, expect, it } from 'vitest'

import { runPreferenceNap, scanWorkspacePassiveNap } from './run-nap'
import { listChatPreferences } from './store'
import { createServiceClient } from '@/lib/supabase/service'

const live = process.env.LIVE_NAP_PROBE === '1'
const XYZ2 = '2526fc16-6d08-487a-80ec-805b88d9845f'
const LINKEDIN_CHAT = 'cd604d02-51ad-4bdc-afe7-7d739646dd31'
const ICE_CREAM_CHAT = '63bb6a2b-c8a3-4125-81b3-542045d63996'
const ACTOR = '3b31b312-ced2-4bd5-8be4-8c396d6a46b9'

describe.skipIf(!live)('live xyz-2 preference nap', () => {
  it('explicit remember of a desk habit is kept (or already stored)', async () => {
    const result = await runPreferenceNap({
      workspaceId: XYZ2,
      actorUserId: ACTOR,
      conversationId: LINKEDIN_CHAT,
      userMessage: 'From now on, always default to LinkedIn carousel.',
      kind: 'explicit',
      dryRun: true,
    })
    expect(result.status).toBe('preview')
    if (result.status === 'preview') {
      expect(result.keep).toBe(true)
      expect(result.signature).toContain('linkedin')
    }
  })

  it('explicit ice cream is dropped', async () => {
    const result = await runPreferenceNap({
      workspaceId: XYZ2,
      actorUserId: ACTOR,
      conversationId: ICE_CREAM_CHAT,
      userMessage: 'can you remember that I like ice cream?',
      kind: 'explicit',
      dryRun: true,
    })
    expect(result.status).toBe('preview')
    if (result.status === 'preview') {
      expect(result.keep).toBe(false)
    }
  })

  it('passive nap on the LinkedIn session returns a verdict without writing', async () => {
    const before = await listChatPreferences(await createServiceClient(), XYZ2)
    const result = await runPreferenceNap({
      workspaceId: XYZ2,
      actorUserId: ACTOR,
      conversationId: LINKEDIN_CHAT,
      userMessage: 'What format will you use for the next post?',
      kind: 'passive',
      dryRun: true,
    })
    const after = await listChatPreferences(await createServiceClient(), XYZ2)
    expect(result.status).toBe('preview')
    if (result.status === 'preview') {
      expect(result.window.length).toBeGreaterThan(0)
      expect(result.source).toBe('dreamed')
    }
    expect(after.map((row) => row.id).sort()).toEqual(before.map((row) => row.id).sort())
  })

  it('scans every open xyz-2 thread without writing', async () => {
    const before = await listChatPreferences(await createServiceClient(), XYZ2)
    const result = await scanWorkspacePassiveNap({
      workspaceId: XYZ2,
      actorUserId: ACTOR,
      dryRun: true,
    })
    const after = await listChatPreferences(await createServiceClient(), XYZ2)
    expect(result.status).toBe('scanned')
    expect(result.checked).toBeGreaterThanOrEqual(2)
    expect(result.threads.length).toBe(result.checked)
    expect(after.map((row) => row.id).sort()).toEqual(before.map((row) => row.id).sort())
  })
})
