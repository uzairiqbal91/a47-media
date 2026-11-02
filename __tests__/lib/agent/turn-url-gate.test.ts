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
    { article_id: 'a-1', modality: 'text', text_kind: 'non_article', format_description: 'a post' },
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

  it('a bare YouTube URL is reference-routed and does not block drafting (D9)', async () => {
    const state = createTurnUrlState('what do you think of https://www.youtube.com/watch?v=abc123')
    expect(state.urls[0].state).toBe('reference_routed')
    const result = await draft(state)
    expect(result.error).not.toMatch(/not resolved/)
  })

  // ENG-1820 — a script written FROM a video needs the video as its source (workspace-context says
  // so too); until it is read, drafting is held, exactly like an unread news link.
  it('a YouTube URL with "write a script" is a source and holds drafting until it is read', async () => {
    const state = createTurnUrlState('watch https://www.youtube.com/watch?v=abc123 and write a script')
    expect(state.urls[0].state).toBe('unresolved')
    const result = await draft(state)
    expect(result.success).toBe(false)
  })

  it('classification is per URL, not per message', () => {
    const msg = 'source: https://news.example/a — and https://cdn.example/logo.png for the look'
    const state = createTurnUrlState(msg)
    expect(state.urls.map((u) => u.state)).toEqual(['unresolved', 'reference_routed'])
    // The second URL must be decided by its RESOURCE TYPE, not by the message: strip the extension
    // and the same message classifies it the same way the first one is classified. Without this the
    // test passes on the `.png` short-circuit alone and proves nothing about per-URL attribution.
    expect(classifyPastedUrl('https://cdn.example/logo', msg)).toBe('unresolved')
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

  it('a tracking parameter inside the URL cannot fake an intent cue (the measured 2026-07-26 defect)', () => {
    // The exact message from the smoke test. `utm_source=` matched the SOURCE cue while "recreate"
    // matched the REFERENCE cue, so a clear instruction classified as ambiguous, the gate blocked the
    // generation, and the operator was asked a question they had already answered.
    const measured =
      'Recreate this style for me https://www.instagram.com/p/Da2NuNXD4iD/?utm_source=ig_web_copy_link&igsh=NTc4MTIwNjQ2YQ==\n\nand explain opus 5'
    expect(createTurnUrlState(measured).urls[0].state).toBe('reference_routed')
  })

  it('cue words in a URL PATH are ignored too — /article/, /story/, /source/', () => {
    for (const path of ['/article/123', '/story/abc', '/source/xyz']) {
      const state = createTurnUrlState(`recreate this look https://site.example${path}`)
      expect(state.urls[0].state, path).toBe('reference_routed')
    }
  })

  it('the ambiguity path is still REACHABLE — the fix must not silently delete R26', () => {
    // If URL-stripping had made `asked` unreachable, AE12 would be quietly lost while every test
    // still passed. Genuine prose ambiguity must still ask.
    expect(
      createTurnUrlState('use this article as a template https://news.example/x').urls[0].state,
    ).toBe('asked')
  })

  it('cues match whole WORDS — "resource" is not "source", "reporter" is not "report"', () => {
    // A reference cue plus a word that merely CONTAINS a source cue must stay reference-routed.
    expect(
      createTurnUrlState('recreate this using our resources https://site.example/x').urls[0].state,
    ).toBe('reference_routed')
    expect(
      createTurnUrlState('recreate this, the reporter said https://site.example/x').urls[0].state,
    ).toBe('reference_routed')
    // …and the real word still fires.
    expect(
      createTurnUrlState('recreate this from the source article https://site.example/x').urls[0].state,
    ).toBe('asked')
  })

  it('classifyPastedUrl is the whole decision, so a reference cue cannot be faked by a URL path', () => {
    // The cue is read from the OPERATOR's WORDS. A hostile page cannot put "use this template" in
    // them, and a URL that merely contains the word does not become a reference.
    const u = 'https://news.example/template-for-tax-reform'
    expect(classifyPastedUrl(u, 'write a piece from this')).toBe('unresolved')
    // The shape `createTurnUrlState` actually produces — the message CONTAINS the URL. The version
    // above passes trivially once URLs are stripped from the haystack; this one is the real case.
    expect(classifyPastedUrl(u, `write a piece from this ${u}`)).toBe('unresolved')
    expect(createTurnUrlState(`write a piece from this ${u}`).urls[0].state).toBe('unresolved')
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
        text_kind: 'non_article',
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

  it('all drafting tools are gated, not just the one that was remembered', async () => {
    for (const tool of ['generate_full_pipeline', 'generate_video']) {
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
      { article_id: 'a-1', modality: 'text', text_kind: 'non_article', format_description: 'a post' },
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

// ── Review round: the two derivations of "the same URL" must agree ───────────────────────────────

/**
 * The gate holds two independently-derived spellings of one link: the substring `extractUrls` pulled
 * from the operator's raw message, and the string a tool result hands back. Compared raw, an ordinary
 * sentence-ending period desynced them — `markTurnUrl` silently no-op'd and every drafting tool was
 * then refused for the rest of the turn with "not read yet" about a page we HAD read and cited.
 *
 * Fail-closed is right for this gate; deadlocking on a source we actually read is not a safe failure.
 */
describe('U6 — a tool result clears the URL it really read, however it is spelled', () => {
  const cases: Array<[string, string, string]> = [
    [
      'a URL ending the operator’s sentence',
      'Please write from https://news.example/a-story.',
      'https://news.example/a-story.',
    ],
    ['a restored trailing slash', 'write from https://news.example/a-story', 'https://news.example/a-story/'],
    ['host case', 'write from https://News.Example/a-story', 'https://news.example/a-story'],
    ['a fragment the reader dropped', 'write from https://news.example/a-story#top', 'https://news.example/a-story'],
  ]

  for (const [name, message, asReturned] of cases) {
    it(`clears on ${name}`, async () => {
      const state = createTurnUrlState(message)
      expect(state.urls[0].state).toBe('unresolved')
      markTurnUrl(state, asReturned, 'read')
      expect(state.urls[0].state).toBe('read')
      const result = await draft(state)
      expect(result.error).not.toMatch(/not resolved/)
    })
  }

  it('still refuses a DIFFERENT path on the same host — normalisation must not merge resources', () => {
    const state = createTurnUrlState('write from https://news.example/a-story')
    markTurnUrl(state, 'https://news.example/a-different-story', 'read')
    expect(state.urls[0].state).toBe('unresolved')
  })

  it('still refuses a different query on the same path', () => {
    const state = createTurnUrlState('write from https://news.example/a?id=1')
    markTurnUrl(state, 'https://news.example/a?id=2', 'read')
    expect(state.urls[0].state).toBe('unresolved')
  })
})

// ── Review round: cue matching is word-bounded ───────────────────────────────────────────────────

/**
 * `hasCue` used a bare `includes()`, so "re-source-" fired inside "resource", "story" inside
 * "storyboard" and "mimic" inside "mimicking". The reference direction is the harmful one: a stray
 * reference cue marks a genuine pasted source `reference_routed`, which CLEARS the gate — so the one
 * structural guard against "the operator's link was never read" stops covering the turn. That is the
 * ENG-176 defect re-entered through the guard built to stop it.
 */
describe('U6 — an incidental substring is not a cue', () => {
  const url = 'https://news.example/a-story'

  it('"mimicking" inside a sentence does not route a source to reference', () => {
    expect(classifyPastedUrl(url, `cover ${url} — our competitor keeps mimicking us`)).not.toBe(
      'reference_routed',
    )
  })

  it('"templated" does not route a source to reference', () => {
    expect(classifyPastedUrl(url, `write a piece from ${url}; keep it templated the usual way`)).not.toBe(
      'reference_routed',
    )
  })

  it('"resource" alone is not a source cue, so a real reference request still routes', () => {
    expect(classifyPastedUrl(url, `use this as a template — it is our best resource ${url}`)).toBe(
      'reference_routed',
    )
  })

  it('the real cues still fire as whole words', () => {
    expect(classifyPastedUrl(url, `use this as a template ${url}`)).toBe('reference_routed')
    expect(classifyPastedUrl(url, `write a piece from ${url}`)).toBe('unresolved')
    expect(classifyPastedUrl(url, `recreate this look, and also cite it ${url}`)).toBe('asked')
  })
})

// ── Review round: an ambiguous link is ASKED about, not decided ──────────────────────────────────

/**
 * The system prompt promises "ASK them and produce nothing until they answer — do not decide it
 * yourself". The drafting gate alone did not keep that promise: the model could call research_topic
 * on the ambiguous link, the successful read would mark it `read`, and the gate would clear — the
 * operator never gets asked, and the model resolves the ambiguity for them.
 */
describe('U6 / R26 — research_topic refuses to pin a URL whose intent is unsettled', () => {
  it('refuses, names the link, and asks the question', async () => {
    const state = createTurnUrlState(
      'recreate this look and cite the article https://news.example/a-story',
    )
    expect(state.urls[0].state).toBe('asked')

    const result = await executeAgentTool(
      'research_topic',
      { topic: 'tax reform', source_urls: ['https://news.example/a-story'] },
      WS,
      USER,
      client,
      null,
      { urls: state },
    )
    expect(result.success).toBe(false)
    expect(result.error).toMatch(/Ask the operator first/)
    expect(result.error).toMatch(/a-story/)
    // Refused, so the state is untouched — the gate still blocks drafting.
    expect(state.urls[0].state).toBe('asked')
  })

  it('matches the asked URL even when the model respells it', async () => {
    const state = createTurnUrlState(
      'recreate this look and cite the article https://news.example/a-story',
    )
    const result = await executeAgentTool(
      'research_topic',
      { topic: 'tax reform', source_urls: ['https://News.Example/a-story/'] },
      WS,
      USER,
      client,
      null,
      { urls: state },
    )
    expect(result.error).toMatch(/Ask the operator first/)
  })
})

// ── Review round: the URL's own text is not the operator's wording ───────────────────────────────

/**
 * Cues were matched against the whole message, URLs included — so a link classified ITSELF. News
 * slugs carry cue words constantly (`/news/story/…`, `/article/…`, `/how-to-recreate-…`), and the
 * reference direction silently clears the gate: `recreate` in a slug marks a pasted source
 * `reference_routed`, nothing blocks drafting, and the operator's link is never read. That is the
 * ENG-176 defect itself, reached through the guard built to prevent it.
 */
describe('U6 — cue words inside the pasted URL do not classify it', () => {
  it('a slug containing "recreate" does not route a bare paste to reference', () => {
    expect(
      classifyPastedUrl(
        'https://news.example/2026/07/how-to-recreate-the-budget-model',
        'https://news.example/2026/07/how-to-recreate-the-budget-model',
      ),
    ).toBe('unresolved')
  })

  it('a slug containing "template" does not route a bare paste to reference', () => {
    const u = 'https://news.example/business/the-new-tax-template-explained'
    expect(classifyPastedUrl(u, `${u}`)).toBe('unresolved')
  })

  it('a slug containing "story" does not manufacture a source cue that forces "asked"', () => {
    const u = 'https://news.example/news/story/12345'
    // Operator words say REFERENCE and only reference — the slug must not add a conflicting cue.
    expect(classifyPastedUrl(u, `use this as a template ${u}`)).toBe('reference_routed')
  })

  it('the operator’s own words still decide', () => {
    const u = 'https://news.example/news/story/12345'
    expect(classifyPastedUrl(u, `write a piece from this ${u}`)).toBe('unresolved')
    expect(classifyPastedUrl(u, `recreate this look, and cite the article ${u}`)).toBe('asked')
  })
})

// ── Review round: a file-looking QUERY does not make a page a file ───────────────────────────────

/**
 * The raster/video short-circuit is the one classification that CLEARS the gate with no server-side
 * read at all, so what counts as "this is image bytes" has to be tight. Matched against the whole
 * URL string, a share-card query parameter answered for the resource: `…/an-article?share=card.png`
 * took the short-circuit and the operator's article left the gate unread.
 */
describe('U6 / R27 — the file-type short-circuit reads the PATH, not the query', () => {
  it('an article with a .png query parameter is still a source', () => {
    const u = 'https://news.example/an-article?share=card.png'
    expect(classifyPastedUrl(u, `write from this ${u}`)).toBe('unresolved')
  })

  it('an article with a .png fragment is still a source', () => {
    const u = 'https://news.example/an-article#hero.png'
    expect(classifyPastedUrl(u, `write from this ${u}`)).toBe('unresolved')
  })

  it('a real image path still short-circuits, query or not', () => {
    expect(classifyPastedUrl('https://cdn.example/logo.png', 'x')).toBe('reference_routed')
    expect(classifyPastedUrl('https://cdn.example/logo.png?v=2', 'x')).toBe('reference_routed')
  })
})

// ── Review round: `asked` is the operator's question, not ours to close ──────────────────────────

describe('U6 / R26 — reading an ambiguous URL does not answer the question for the operator', () => {
  const msg = 'recreate this look and cite the article https://news.example/a-story'

  it('a successful read cannot promote `asked` to `read`', async () => {
    const state = createTurnUrlState(msg)
    expect(state.urls[0].state).toBe('asked')
    // Exactly what executeResearchTopic does on success with a pinned URL.
    markTurnUrl(state, 'https://news.example/a-story', 'read')
    expect(state.urls[0].state).toBe('asked')
    // And the gate still blocks, so the turn cannot draft around the unanswered question.
    const result = await draft(state)
    expect(result.error).toMatch(/SOURCE to write from, or a visual REFERENCE/)
  })

  it('a failed read may still mark it refused — the turn stays blocked either way', () => {
    const state = createTurnUrlState(msg)
    markTurnUrl(state, 'https://news.example/a-story', 'refused', 'the site did not respond in time.')
    expect(state.urls[0].state).toBe('refused')
  })

  it('server-side proof of the RESOURCE TYPE may still route it to reference', () => {
    const state = createTurnUrlState(msg)
    // What executeReadImageUrl does only after the magic-byte gate proved raster bytes.
    markTurnUrl(state, 'https://news.example/a-story', 'reference_routed')
    expect(state.urls[0].state).toBe('reference_routed')
  })
})
