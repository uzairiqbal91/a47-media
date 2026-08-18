/**
 * ENG-334 U1 — the per-turn state carries the researched article's IDENTITY, and it round-trips the
 * durable store.
 *
 * `persistedTurnStateSchema` is the strict validator on both ends of `agent_tasks.input.turnState`.
 * Save calls `.parse()` (an undeclared key THROWS, which is a production outage on the research
 * step) and load calls `.safeParse()` with a fresh-state fallback (a rejected row SILENTLY wipes the
 * turn's recorded research outcome). So the identity field has to be declared here in the same
 * change that writes it, and a row persisted BEFORE the field existed has to keep loading.
 *
 * This file exists because `turn-state-store.ts` shipped with no tests at all.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  agentToolContextFromTurnState,
  loadAgentTurnState,
  saveAgentTurnState,
  type PersistedAgentTurnState,
} from '../turn-state-store'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const WORKSPACE_ID = '50000000-0000-4000-8000-000000000005'
const ARTICLE_ID = '1beb6dfc-a9b3-4f8a-9a06-1e0c4e5b3f21'

/**
 * A one-row `agent_tasks` fake. `saved` captures the exact jsonb the store wrote, so a test can
 * feed it straight back into `loadAgentTurnState` — that IS the round trip.
 */
function taskClient(input: Record<string, unknown>) {
  const state = { input }
  const client = {
    from() {
      return {
        select: () => ({
          eq: () => ({
            eq: () => ({
              single: async () => ({ data: { input: state.input }, error: null }),
            }),
          }),
        }),
        update: (payload: { input: Record<string, unknown> }) => {
          state.input = payload.input
          return { eq: () => ({ eq: async () => ({ error: null }) }) }
        },
      }
    },
  }
  return { client: client as unknown as SupabaseClient, state }
}

function freshState(): PersistedAgentTurnState {
  return {
    urls: { urls: [] },
    research: { outcome: 'factual', articleId: ARTICLE_ID },
  }
}

describe('persisted turn state — the researched article identity (ENG-334 U1)', () => {
  it('loads a row persisted BEFORE the identity field with its outcome intact (AE7)', async () => {
    // Byte-for-byte what the store wrote before this change: no `articleId` anywhere.
    const { client } = taskClient({
      message: 'write an article on the recent malaysia DAP convention',
      turnState: {
        urls: { urls: [{ url: 'https://example.com/a', state: 'read' }] },
        research: { outcome: 'factual' },
      },
    })

    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    // The fallback would have reset this to null and silently disarmed the whole turn.
    expect(loaded.research.outcome).toBe('factual')
    expect(loaded.research.articleId ?? null).toBeNull()
    expect(loaded.urls.urls).toEqual([{ url: 'https://example.com/a', state: 'read' }])
  })

  it('round-trips state saved WITH the identity (AE7)', async () => {
    const { client, state } = taskClient({ message: 'hello' })

    await saveAgentTurnState(client, TASK_ID, WORKSPACE_ID, freshState())
    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    expect((state.input.turnState as { research: unknown }).research)
      .toEqual({ outcome: 'factual', articleId: ARTICLE_ID })
    expect(loaded.research).toEqual({ outcome: 'factual', articleId: ARTICLE_ID })
    // The save must not drop the sibling keys it read.
    expect(state.input.message).toBe('hello')
  })

  it('round-trips a null identity', async () => {
    const { client } = taskClient({})

    await saveAgentTurnState(client, TASK_ID, WORKSPACE_ID, {
      urls: { urls: [] },
      research: { outcome: null, articleId: null },
    })
    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    expect(loaded.research.outcome).toBeNull()
    expect(loaded.research.articleId).toBeNull()
  })

  it('still REJECTS an undeclared key on save — the strictness is the contract', async () => {
    const { client } = taskClient({})

    await expect(saveAgentTurnState(client, TASK_ID, WORKSPACE_ID, {
      urls: { urls: [] },
      research: { outcome: 'factual', articleId: ARTICLE_ID, somethingNobodyDeclared: 1 },
    } as unknown as PersistedAgentTurnState)).rejects.toThrow()
  })

  it('carries the identity into the tool context the executors read', async () => {
    const context = agentToolContextFromTurnState(TASK_ID, freshState(), 'call-1')

    expect(context.research?.articleId).toBe(ARTICLE_ID)
    expect(context.agentTaskId).toBe(TASK_ID)
  })
})
