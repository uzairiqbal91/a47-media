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
import { EVERGREEN_BEAT_NOTE } from '@/lib/automation/evergreen-beat'
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { recordEffectiveWindow } from '@/lib/agent/agent-tools'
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
          // ENG-1928 — the save is guarded on the stored watch count; one caller always wins.
          const written = { select: async () => ({ data: [{ id: 'task' }], error: null }) }
          return { eq: () => ({ eq: () => ({ is: () => written, eq: () => written }) }) }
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
    recency: { timeWordsPresent: false, requestedDays: null, matchedPhrase: null, timezone: 'UTC' },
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
    // ENG-335 — the pre-field row gets its window RE-DERIVED from the same stamped input rather than
    // being left absent, so an in-flight turn does not silently revert to unbounded search.
    expect(loaded.recency.requestedDays).toBe(30)
    expect(loaded.recency.timeWordsPresent).toBe(true)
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
      recency: { timeWordsPresent: false, requestedDays: null, matchedPhrase: null, timezone: 'UTC' },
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
      recency: { timeWordsPresent: false, requestedDays: null, matchedPhrase: null, timezone: 'UTC' },
    } as unknown as PersistedAgentTurnState)).rejects.toThrow()
  })

  it('carries the identity into the tool context the executors read', async () => {
    const context = agentToolContextFromTurnState(TASK_ID, freshState(), 'call-1')

    expect(context.research?.articleId).toBe(ARTICLE_ID)
    expect(context.agentTaskId).toBe(TASK_ID)
  })
})

describe('persisted turn state — the recency window (ENG-335 U2)', () => {
  const RECENCY: PersistedAgentTurnState['recency'] = {
    timeWordsPresent: true,
    requestedDays: 2,
    matchedPhrase: 'latest',
    timezone: 'Asia/Kuala_Lumpur',
    effectiveDays: 7,
    // ENG-848 — both guard fields, as a turn saved after the guard shipped carries them.
    olderCoverageAsked: false,
    // ENG-1359 — the Evergreen beat switch, off for a chat message.
    evergreenBeat: false,
    thinSearchSeen: true,
  }

  it('ENG-848 — a window saved BEFORE the guard re-derives olderCoverageAsked from the stamped message', async () => {
    const { client } = taskClient({ message: 'the latest on the budget, and the background to it', timezone: 'Asia/Kuala_Lumpur' })
    const { olderCoverageAsked: _dropped, thinSearchSeen: _alsoNew, evergreenBeat: _newer, ...legacy } = RECENCY

    await saveAgentTurnState(client, TASK_ID, WORKSPACE_ID, {
      urls: { urls: [] },
      research: { outcome: null, articleId: null },
      recency: legacy,
    })
    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    // Derived, never defaulted to false — that would strip a widen the operator explicitly asked for.
    expect(loaded.recency).toEqual({ ...legacy, olderCoverageAsked: true, evergreenBeat: false })
  })

  it('ENG-1359 — a window saved before evergreenBeat re-derives it from the stamped message', async () => {
    const { client } = taskClient({ message: `prompt patterns\n\n${EVERGREEN_BEAT_NOTE}`, timezone: 'Asia/Kuala_Lumpur' })
    const { evergreenBeat: _dropped, ...legacy } = RECENCY

    await saveAgentTurnState(client, TASK_ID, WORKSPACE_ID, {
      urls: { urls: [] },
      research: { outcome: null, articleId: null },
      recency: legacy,
    })
    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    expect(loaded.recency).toEqual({ ...legacy, evergreenBeat: true })
  })

  it('round-trips a window through save → load without falling back to a fresh state', async () => {
    const { client, state } = taskClient({ message: 'the latest on the budget', timezone: 'Asia/Kuala_Lumpur' })

    await saveAgentTurnState(client, TASK_ID, WORKSPACE_ID, {
      urls: { urls: [] },
      research: { outcome: null, articleId: null },
      recency: RECENCY,
    })
    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    expect((state.input.turnState as { recency: unknown }).recency).toEqual(RECENCY)
    expect(loaded.recency).toEqual(RECENCY)
  })

  it('distinguishes an UNBOUNDED effective window from one that has not run yet', async () => {
    const { client } = taskClient({ message: 'the latest on the budget' })

    await saveAgentTurnState(client, TASK_ID, WORKSPACE_ID, {
      urls: { urls: [] },
      research: { outcome: null, articleId: null },
      recency: { ...RECENCY, effectiveDays: null },
    })
    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    // `null` is a rung (unbounded); `undefined` is "no research yet". Collapsing them would make a
    // turn's first call look like one that had already exhausted the ladder.
    expect(loaded.recency.effectiveDays).toBeNull()
  })

  it('derives the window from the RAW message, in the stamped timezone', async () => {
    const { client } = taskClient({
      message: 'write an article on the recent malaysia DAP convention',
      timezone: 'Asia/Kuala_Lumpur',
    })

    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    expect(loaded.recency.requestedDays).toBe(30)
    expect(loaded.recency.timezone).toBe('Asia/Kuala_Lumpur')
  })

  it('falls back to UTC when the input carries no stamped timezone', async () => {
    const { client } = taskClient({ message: 'what happened today' })

    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    expect(loaded.recency.timezone).toBe('UTC')
    expect(loaded.recency.requestedDays).toBe(1)
  })

  it('a schema-fallback re-parse re-derives the IDENTICAL window from the same stamped input', async () => {
    const input = { message: 'the latest on the floods', timezone: 'Asia/Dubai' }
    const { client } = taskClient({ ...input, turnState: { nonsense: true } })

    const first = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)
    const second = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    expect(first.recency).toEqual(second.recency)
    expect(first.recency.requestedDays).toBe(2)
    expect(first.recency.timezone).toBe('Asia/Dubai')
  })

  it('two research calls in one turn read the SAME window object — one computation, by reference', async () => {
    const { client } = taskClient({ message: 'the latest on the floods' })
    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)

    const first = agentToolContextFromTurnState(TASK_ID, loaded, 'call-1')
    const second = agentToolContextFromTurnState(TASK_ID, loaded, 'call-2')

    expect(first.recency).toBe(second.recency)
    recordEffectiveWindow(first.recency, 30)
    expect(second.recency?.effectiveDays).toBe(30)
  })

  it('the effective window is monotonic — a later call may widen it but never narrow it', () => {
    const state: PersistedAgentTurnState['recency'] = { ...RECENCY, effectiveDays: undefined }

    recordEffectiveWindow(state, 2)
    expect(state.effectiveDays).toBe(2)
    recordEffectiveWindow(state, 30)
    expect(state.effectiveDays).toBe(30)
    recordEffectiveWindow(state, 7)
    expect(state.effectiveDays).toBe(30)
    recordEffectiveWindow(state, null)
    expect(state.effectiveDays).toBeNull()
    recordEffectiveWindow(state, 7)
    expect(state.effectiveDays).toBeNull()
  })
})

describe('persisted turn state — the X thread cache (ENG-792)', () => {
  const THREAD = {
    tweets: [
      { id: '2100306604344132055', text: 'This starry view…', createdAt: 'Wed Sep 16 19:31:30 +0000 2026', outboundLinks: ['https://science.nasa.gov/webb-brown-dwarfs'] },
      { id: '2100306607850561752', text: 'Brown dwarfs are sometimes called "failed stars."', createdAt: null, outboundLinks: [] },
    ],
    truncated: false,
    dropped: 0,
    lookup: 'ok' as const,
  }

  it('round-trips a thread read this turn, so the research read after read_social_post finds it', async () => {
    const { client } = taskClient({})
    await saveAgentTurnState(client, TASK_ID, WORKSPACE_ID, {
      ...freshState(),
      urls: { urls: [], xThreads: { '2100306604344132055': THREAD } },
    })
    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)
    expect(loaded.urls.xThreads).toEqual({ '2100306604344132055': THREAD })
  })

  it('a row persisted without the cache still loads, and the context carries the same urls object', async () => {
    const { client } = taskClient({ turnState: { urls: { urls: [] }, research: { outcome: null } } })
    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)
    expect(loaded.urls.xThreads).toBeUndefined()
    const context = agentToolContextFromTurnState(TASK_ID, loaded)
    expect(context.urls).toBe(loaded.urls)
  })
})

describe('persisted turn state — a headline that names an old year (ENG-1021)', () => {
  it('saves a fresh turn whose message says "since 1996" instead of refusing it', async () => {
    // The 4 Oct A47 routine pick, verbatim. Before the fix the derived window was ~10,870 days, the
    // save `.parse()` threw `too_big`, and all three research retries failed the same way.
    const { client, state } = taskClient({
      message: 'UAE reach first Gulf Cup final against Saudi Arabia since 1996',
    })

    const loaded = await loadAgentTurnState(client, TASK_ID, WORKSPACE_ID)
    expect(loaded.recency.timeWordsPresent).toBe(false)
    expect(loaded.recency.requestedDays).toBeNull()

    await expect(saveAgentTurnState(client, TASK_ID, WORKSPACE_ID, loaded)).resolves.toBeUndefined()
    expect((state.input.turnState as PersistedAgentTurnState).recency.requestedDays).toBeNull()
  })
})

describe('persisted turn state — a lost watch-count race (ENG-1928)', () => {
  it('still saves after eight lost races instead of throwing', async () => {
    const row = {
      input: {
        message: 'hello',
        turnState: {
          urls: { urls: [], watchVideoCalls: 1, watchVideoClaims: ['effect-a'] },
          research: { outcome: null, articleId: null },
          recency: { timeWordsPresent: false, requestedDays: null, matchedPhrase: null, timezone: 'UTC' },
        },
      } as Record<string, unknown>,
    }
    let casAttempts = 0
    const client = {
      from() {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({ data: { input: structuredClone(row.input) }, error: null }),
              }),
            }),
          }),
          update: (payload: { input: Record<string, unknown> }) => {
            const filters: { column: string }[] = []
            const run = async () => {
              if (filters.some((filter) => filter.column.includes('watchVideoCalls'))) {
                casAttempts += 1
                return { data: [], error: null }
              }
              row.input = payload.input
              return { data: [{ id: TASK_ID }], error: null }
            }
            const builder: {
              eq: (column: string, value: unknown) => typeof builder
              is: (column: string, value: unknown) => typeof builder
              select: () => Promise<{ data: { id: string }[]; error: null }>
              then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise<unknown>
            } = {
              eq: (column) => { filters.push({ column }); return builder },
              is: (column) => { filters.push({ column }); return builder },
              select: () => run(),
              then: (resolve, reject) => run().then(resolve, reject),
            }
            return builder
          },
        }
      },
    }

    await expect(saveAgentTurnState(client as unknown as SupabaseClient, TASK_ID, WORKSPACE_ID, {
      urls: { urls: [] },
      research: { outcome: 'factual', articleId: ARTICLE_ID },
      recency: { timeWordsPresent: false, requestedDays: null, matchedPhrase: null, timezone: 'UTC' },
    })).resolves.toBeUndefined()

    expect(casAttempts).toBe(8)
    const saved = row.input.turnState as PersistedAgentTurnState
    expect(saved.research.outcome).toBe('factual')
    expect(saved.research.articleId).toBe(ARTICLE_ID)
    expect(saved.urls.watchVideoCalls).toBe(1)
    expect(saved.urls.watchVideoClaims).toEqual(['effect-a'])
  })
})
