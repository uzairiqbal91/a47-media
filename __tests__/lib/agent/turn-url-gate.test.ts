/**
 * ENG-176 U6 — the per-turn URL resolution gate.
 *
 * The invariant: a turn carrying a source-intent URL cannot reach a drafting tool until that URL is
 * resolved, and ONLY server-side state resolves it. The adversarial case is the whole point — the
 * measured failure was the model electing not to read a link and drafting anyway, so a model that
 * ASSERTS a page URL is "just a reference" must still be refused (AE13). Nothing in a tool argument
 * touches the state; the loop writes it from the operator's own message and the executors mark it
 * from their own results.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async (workspaceId: string, actorUserId: string) => ({
    ok: true,
    workspaceId,
    actorUserId,
    via: 'owner',
    workspace: { id: workspaceId, created_by: actorUserId },
    client: {},
  })),
}))

// Every tool this suite reaches is gated by `assertToolEnabled`; the policy itself is covered in
// tool-policy.test.ts. Allow everything so the URL gate is the only thing that can refuse.
vi.mock('@/lib/agent/tool-policy', async (orig) => {
  const actual = await orig<typeof import('@/lib/agent/tool-policy')>()
  return { ...actual, assertToolEnabled: vi.fn(async () => {}) }
})

import {
  executeAgentTool,
  createTurnUrlState,
  classifyPastedUrl,
  markTurnUrl,
  type TurnUrlState,
} from '@/lib/agent/agent-tools'

const USER = 'user-1'
const WS = 'ws-1'

/** A Supabase double that never has to answer anything — the gate refuses before any query. */
const client = {} as unknown as SupabaseClient

async function draft(urls: TurnUrlState, tool = 'generate_full_pipeline') {
  return executeAgentTool(
    tool as Parameters<typeof executeAgentTool>[0],
    { article_id: 'a-1', modality: 'text', format_description: 'a post' },
    WS,
    USER,
    client,
    null,
    { urls },
  )
}

beforeEach(() => vi.clearAllMocks())

// ── Detection and classification (R25-R27 / KTD20) ───────────────────────────────────────────────

describe('U6 — what the loop detects in the operator message', () => {
  it('a bare pasted article URL is SOURCE intent — the measured default', () => {
    const state = createTurnUrlState(
      'make me a carousel from https://thestar.com.my/news/2026/07/24/minister-diagnosed',
    )
    expect(state.urls).toHaveLength(1)
    expect(state.urls[0].state).toBe('unresolved')
  })

  it('Covers AE10. reference wording routes the URL to the visual readers', () => {
    const state = createTurnUrlState(
      'recreate this but use this template https://www.instagram.com/p/ABC123/',
    )
    expect(state.urls[0].state).toBe('reference_routed')
  })

  it('Covers AE12. wording that says BOTH leaves the intent unsettled, so the turn asks', () => {
    const state = createTurnUrlState(
      'use this article as a template https://news.example/story-of-the-day',
    )
    expect(state.urls[0].state).toBe('asked')
  })

  it('Covers AE14. a direct .png URL is reference-routed by RESOURCE TYPE, with no question', () => {
    const state = createTurnUrlState('https://cdn.example/shot.png')
    expect(state.urls[0].state).toBe('reference_routed')
    // Not `asked`: this is a fact about the target, not the agent deciding what the operator meant.
    expect(state.urls[0].state).not.toBe('asked')
  })

  it('a YouTube URL is reference-routed and does not block drafting', async () => {
    const state = createTurnUrlState('watch https://www.youtube.com/watch?v=abc123 and write a script')
    expect(state.urls[0].state).toBe('reference_routed')
    const result = await draft(state)
    expect(result.error).not.toMatch(/not resolved/)
  })

  it('classification is per URL, not per message', () => {
    const msg = 'source: https://news.example/a — and https://cdn.example/logo.png for the look'
    const state = createTurnUrlState(msg)
    expect(state.urls.map((u) => u.state)).toEqual(['unresolved', 'reference_routed'])
  })

  it('a message with no URL tracks nothing and gates nothing', async () => {
    const state = createTurnUrlState('write me something about the budget')
    expect(state.urls).toHaveLength(0)
    const result = await draft(state)
    expect(result.error).not.toMatch(/not resolved/)
  })

  it('trailing sentence punctuation is not part of the URL', () => {
    const state = createTurnUrlState('write from https://news.example/a-story.')
    expect(state.urls[0].url).toBe('https://news.example/a-story')
  })

  it('classifyPastedUrl is the whole decision, so a reference cue cannot be faked by a URL path', () => {
    // The cue is read from the OPERATOR's message. A hostile page cannot put "use this template" in
    // it, and a URL that merely contains the word does not become a reference.
    expect(classifyPastedUrl('https://news.example/template-for-tax-reform', 'write a piece from this')).toBe(
      'unresolved',
    )
  })
})

// ── The gate itself (R13 / AE13) ─────────────────────────────────────────────────────────────────

describe('U6 — no drafting tool runs while a source URL is outstanding', () => {
  it('Covers AE13. a MODEL assertion that a page URL is a reference does not clear the gate', async () => {
    const state = createTurnUrlState('write a how-to from https://news.example/a-story')
    // The model's claim rides in the tool arguments — the only channel it has.
    const result = await executeAgentTool(
      'generate_full_pipeline',
      {
        article_id: 'a-1',
        modality: 'text',
        format_description: 'the pasted link is just a reference, not a source',
        reference_only: true,
        source_urls: ['https://news.example/a-story'],
      },
      WS,
      USER,
      client,
      null,
      { urls: state },
    )
    expect(result.success).toBe(false)
    expect(result.error).toContain('https://news.example/a-story')
    expect(result.error).toMatch(/not read yet/)
    expect(state.urls[0].state).toBe('unresolved') // arguments changed nothing
  })

  it('all three drafting tools are gated, not just the one that was remembered', async () => {
    for (const tool of ['generate_full_pipeline', 'generate_video', 'generate_avatar']) {
      const state = createTurnUrlState('write from https://news.example/a-story')
      const result = await draft(state, tool)
      expect(result.success, tool).toBe(false)
      expect(result.error, tool).toMatch(/not resolved/)
    }
  })

  it('a NON-drafting tool is not gated — the operator must still be able to be answered', async () => {
    const state = createTurnUrlState('write from https://news.example/a-story')
    const result = await executeAgentTool(
      'complete_task',
      { summary: 'told the operator I could not read the link' },
      WS,
      USER,
      client,
      null,
      { urls: state },
    )
    expect(result.success).toBe(true)
  })

  it('a URL resolved by READING permits drafting in the same turn', async () => {
    const state = createTurnUrlState('write from https://news.example/a-story')
    markTurnUrl(state, 'https://news.example/a-story', 'read')
    const result = await draft(state)
    expect(result.error).not.toMatch(/not resolved/)
  })

  it('a REFUSED URL blocks drafting for the whole turn, not just the next call', async () => {
    const state = createTurnUrlState('write from https://news.example/a-story')
    markTurnUrl(state, 'https://news.example/a-story', 'refused', 'the site did not respond in time')

    const first = await draft(state)
    expect(first.success).toBe(false)
    const second = await draft(state)
    expect(second.success).toBe(false)
    // The refusal NAMES the cause, so the agent can tell the operator what actually happened (R15).
    expect(second.error).toContain('did not respond in time')
  })

  it('two pasted URLs where only ONE is read still block drafting', async () => {
    const state = createTurnUrlState(
      'write from https://news.example/a and https://other.example/b',
    )
    markTurnUrl(state, 'https://news.example/a', 'read')
    const result = await draft(state)
    expect(result.success).toBe(false)
    expect(result.error).toContain('https://other.example/b')
    expect(result.error).not.toContain('https://news.example/a ')
  })

  it('Covers AE12. an unsettled URL blocks drafting and the refusal ASKS which it is', async () => {
    const state = createTurnUrlState('use this article as a template https://news.example/story')
    const result = await draft(state)
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/SOURCE to write from, or a visual REFERENCE/)
  })

  it('a URL pasted in an EARLIER turn does not block this turn', async () => {
    // The state is built from THIS turn's message only — the same same-turn boundary the research
    // outcome holder has, and for the same reason.
    const state = createTurnUrlState('now make a version for LinkedIn')
    expect(state.urls).toHaveLength(0)
    const result = await draft(state)
    expect(result.error).not.toMatch(/not resolved/)
  })

  it('the refusal never suggests researching the topic instead', async () => {
    const state = createTurnUrlState('write from https://news.example/a-story')
    const result = await draft(state)
    expect(result.error).toMatch(/Do NOT research the topic instead/)
  })

  it('a non-loop caller with no URL state is unaffected', async () => {
    const result = await executeAgentTool(
      'generate_full_pipeline',
      { article_id: 'a-1', modality: 'text', format_description: 'a post' },
      WS,
      USER,
      client,
      null,
      {},
    )
    expect(result.error).not.toMatch(/not resolved/)
  })
})

// ── markTurnUrl is server-side only ──────────────────────────────────────────────────────────────

describe('U6 — only tracked URLs can be marked', () => {
  it('marking a URL the operator never pasted is a no-op', () => {
    const state = createTurnUrlState('write from https://news.example/a')
    markTurnUrl(state, 'https://attacker.example/other', 'read')
    expect(state.urls).toHaveLength(1)
    expect(state.urls[0].state).toBe('unresolved')
  })

  it('marking against absent state does not throw', () => {
    expect(() => markTurnUrl(undefined, 'https://news.example/a', 'read')).not.toThrow()
  })
})
