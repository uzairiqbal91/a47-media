/**
 * ENG-482 — the trend scan's honesty properties.
 *
 * Every case here is a MEASURED failure mode from the 2026-09-03 platform reality check, not an
 * imagined one. The headline finding was that a scan which correctly reported "nothing found" still
 * carried 8 x.com citations in its annotation envelope (29 on a refusing Reddit scan) — so the
 * envelope is the search's, not the model's answer, and anything rendered from it directly would
 * show evidence beneath a result that has none.
 */
import { describe, expect, it } from 'vitest'

import {
  MAX_LINKS_PER_TOPIC,
  MAX_SCAN_TOPICS,
  SCAN_PLATFORMS,
  SCAN_PLATFORM_SPECS,
  SCAN_WINDOW_HOURS,
  buildScanSystemPrompt,
  postIdentity,
  selectScanTopics,
} from '../scan-trending'
import { EXPECTED_AGENT_TOOLS } from '../tool-registry-types'
import { getAgentToolRegistration } from '../tool-registry'
import { isSocialHost } from '@/lib/net/social-hosts'
import { GATED_TOOLS, resolveEnabledTools } from '../tool-policy'
import { TOOL_OUTPUT_SCHEMAS, TOOL_SAFE_OUTPUT_CONTRACTS } from '../tool-output-contracts'
import {
  scanStatusFromToolResult,
  toolStepDetail,
} from '@/components/workspace/chat-tool-group'

const xSpec = SCAN_PLATFORM_SPECS.x
const redditSpec = SCAN_PLATFORM_SPECS.reddit

const topic = (over: Record<string, unknown> = {}) => ({
  topic: 'UAE open finance licensing',
  why_trending: 'CBUAE published new participant rules.',
  traction: 'low',
  discussion_links: ['https://x.com/KhaleejiAPI/status/2095035623539343789'],
  ...over,
})

/**
 * The regression that nearly shipped. MEASURED live on 2026-09-03: for one and the same post, X's
 * citation envelope says `https://x.com/i/status/<id>` (the canonical `/i/` placeholder) while the
 * model writes `https://x.com/<handle>/status/<id>`. An exact-string allow-list therefore rejected
 * all five genuine posts and reported `nothing_found` — a false negative indistinguishable, from the
 * outside, from an honest empty result.
 */
describe('corroboration matches the post, not the spelling of its URL', () => {
  const ID = '2095035623539343789'
  const canonical = `https://x.com/i/status/${ID}`
  const withHandle = `https://x.com/KhaleejiAPI/status/${ID}`

  it('accepts the handle form against a canonical /i/ citation', () => {
    const out = selectScanTopics(
      { topics: [topic({ discussion_links: [withHandle] })] },
      [canonical],
      xSpec,
    )

    expect(out).toHaveLength(1)
    // The handle form is what gets shown — it says who posted; the /i/ form does not.
    expect(out[0].discussion_links).toEqual([withHandle])
  })

  it('treats the two spellings as one post rather than two links', () => {
    const out = selectScanTopics(
      { topics: [topic({ discussion_links: [withHandle, canonical] })] },
      [canonical],
      xSpec,
    )

    expect(out[0].discussion_links).toEqual([withHandle])
  })

  it('still rejects a different post id on the same handle', () => {
    const out = selectScanTopics(
      { topics: [topic({ discussion_links: [`https://x.com/KhaleejiAPI/status/1234567890123456789`] })] },
      [canonical],
      xSpec,
    )

    expect(out).toEqual([])
  })

  it('derives identity from the id on X and the thread id on Reddit', () => {
    expect(postIdentity(canonical)).toBe(`x:${ID}`)
    expect(postIdentity(withHandle)).toBe(`x:${ID}`)
    expect(postIdentity(`https://twitter.com/Reuters/status/${ID}`)).toBe(`x:${ID}`)
    expect(postIdentity('https://www.reddit.com/r/CryptoCurrency/comments/1vyrmtf/revolut_joins/'))
      .toBe('reddit:1vyrmtf')
    expect(postIdentity('https://www.reddit.com/r/crypto/comments/1vyrmtf/other_slug/'))
      .toBe('reddit:1vyrmtf')
  })

  it('fails closed on a URL it cannot identify', () => {
    expect(postIdentity('not a url')).toBeNull()
    expect(postIdentity('https://x.com')).toBeNull()
    expect(postIdentity('https://x.com/')).toBeNull()
  })
})

describe('selectScanTopics — the search envelope is not the answer', () => {
  it('keeps a topic whose link search actually returned', () => {
    const url = 'https://x.com/KhaleejiAPI/status/2095035623539343789'
    const out = selectScanTopics({ topics: [topic()] }, [url], xSpec)

    expect(out).toHaveLength(1)
    expect(out[0].discussion_links).toEqual([url])
    expect(out[0].rank).toBe(1)
  })

  /**
   * The core anti-hallucination property. A model that writes a plausible post URL search never
   * retrieved must not have it shown as chatter — and with nothing left behind the topic, the topic
   * goes too, which is what turns an invented list into `nothing_found` rather than a story pitch.
   */
  it('drops a link the search envelope never contained, and the topic with it', () => {
    const out = selectScanTopics(
      { topics: [topic({ discussion_links: ['https://x.com/someone/status/1111111111111111111'] })] },
      ['https://x.com/KhaleejiAPI/status/2095035623539343789'],
      xSpec,
    )

    expect(out).toEqual([])
  })

  /**
   * MEASURED: the obscure-beat probe returned `NO_X_RESULTS` in the text alongside 8 x.com
   * citations. Handing those citations to the renderer would put 8 posts under a scan that found
   * nothing. An empty topic list must survive a full envelope untouched.
   */
  it('returns nothing when the model found nothing, however full the envelope is', () => {
    const envelope = Array.from(
      { length: 8 },
      (_, i) => `https://x.com/i/status/209526565361147110${i}`,
    )

    expect(selectScanTopics({ topics: [] }, envelope, xSpec)).toEqual([])
  })

  it('drops a link that is corroborated but sits on another platform', () => {
    const offPlatform = 'https://www.reddit.com/r/CryptoCurrency/comments/1vyrmtf/revolut/'
    const out = selectScanTopics(
      { topics: [topic({ discussion_links: [offPlatform] })] },
      [offPlatform],
      xSpec,
    )

    expect(out).toEqual([])
  })

  it('accepts twitter.com as X, and subdomains of a platform host', () => {
    const legacy = 'https://twitter.com/Reuters/status/2089662369718788459'
    const sub = 'https://www.reddit.com/r/CryptoCurrency/comments/1vyrmtf/revolut/'

    expect(selectScanTopics({ topics: [topic({ discussion_links: [legacy] })] }, [legacy], xSpec))
      .toHaveLength(1)
    expect(selectScanTopics({ topics: [topic({ discussion_links: [sub] })] }, [sub], redditSpec))
      .toHaveLength(1)
  })

  it('rejects a lookalike host that merely ends with the platform name', () => {
    const evil = 'https://notx.com.attacker.example/status/1'
    expect(selectScanTopics({ topics: [topic({ discussion_links: [evil] })] }, [evil], xSpec))
      .toEqual([])
  })

  /**
   * ⚠ AN AUTHORITY IS NOT A SCHEME, and `discussion_links` ends up in an `href`.
   *
   * `new URL('javascript://x.com/i/status/<id>%0Aalert(1)')` reports hostname `x.com` and a pathname
   * that yields identity `x:<id>`. With a real post id that identity MATCHES one search genuinely
   * returned, so the corroboration allow-list passes it, and the panel renders the model's own
   * string as a clickable link. The model writes these, so they are untrusted input into the DOM.
   */
  it('refuses a javascript: URL that borrows a real post identity', () => {
    const realPost = 'https://x.com/i/status/2095035623539343789'
    const evil = 'javascript://x.com/i/status/2095035623539343789%0Aalert(document.cookie)'

    // The identity really would collide — that is why the scheme check has to exist.
    expect(postIdentity(realPost)).toBe('x:2095035623539343789')
    expect(postIdentity(evil)).toBeNull()

    expect(selectScanTopics(
      { topics: [topic({ discussion_links: [evil] })] },
      [realPost, evil],
      xSpec,
    )).toEqual([])
  })

  it('refuses other non-http schemes carrying a platform authority', () => {
    for (const evil of [
      'data://x.com/i/status/2095035623539343789',
      'file://x.com/i/status/2095035623539343789',
      'vbscript://x.com/i/status/2095035623539343789',
    ]) {
      expect(postIdentity(evil), evil).toBeNull()
    }
  })

  it('still accepts plain http as well as https', () => {
    expect(postIdentity('http://x.com/i/status/2095035623539343789')).toBe('x:2095035623539343789')
  })

  it('caps links per topic and topics per scan', () => {
    const urls = Array.from({ length: 12 }, (_, i) => `https://x.com/a/status/${1000 + i}`)
    const many = Array.from({ length: MAX_SCAN_TOPICS + 4 }, (_, i) =>
      topic({ topic: `subject number ${i}`, discussion_links: urls }))

    const out = selectScanTopics({ topics: many }, urls, xSpec)

    expect(out).toHaveLength(MAX_SCAN_TOPICS)
    for (const t of out) expect(t.discussion_links.length).toBeLessThanOrEqual(MAX_LINKS_PER_TOPIC)
  })

  it('collapses a repeated subject and renumbers ranks contiguously', () => {
    const a = 'https://x.com/a/status/1'
    const b = 'https://x.com/b/status/2'
    const out = selectScanTopics(
      {
        topics: [
          topic({ topic: 'UAE open finance', discussion_links: [a] }),
          topic({ topic: 'uae OPEN finance', discussion_links: [b] }),
          topic({ topic: 'Digital dirham rollout', discussion_links: [b] }),
        ],
      },
      [a, b],
      xSpec,
    )

    expect(out.map((t) => t.topic)).toEqual(['UAE open finance', 'Digital dirham rollout'])
    expect(out.map((t) => t.rank)).toEqual([1, 2])
  })

  it('survives malformed model output without throwing', () => {
    const url = 'https://x.com/a/status/1'
    expect(selectScanTopics(null, [url], xSpec)).toEqual([])
    expect(selectScanTopics({}, [url], xSpec)).toEqual([])
    expect(selectScanTopics({ topics: 'nope' }, [url], xSpec)).toEqual([])
    expect(selectScanTopics({ topics: [null, 7, 'x'] }, [url], xSpec)).toEqual([])
    expect(selectScanTopics({ topics: [topic({ topic: 'a' })] }, [url], xSpec)).toEqual([])
    expect(selectScanTopics({ topics: [topic({ discussion_links: 'no' })] }, [url], xSpec)).toEqual([])
    expect(selectScanTopics({ topics: [topic({ discussion_links: ['not a url'] })] }, ['not a url'], xSpec))
      .toEqual([])
  })
})

/**
 * ⚠ THE GUARANTEE THIS WHOLE FEATURE RESTS ON, checked against the list that actually enforces it.
 *
 * The design claims scan results are MECHANICALLY incapable of becoming sources: `verify-sources.ts`
 * rejects a search-supplied candidate on a social host, and `content-class.ts` refuses to publish
 * content sourced only from them. That was true for X and false for Reddit — `reddit.com` was simply
 * not on the list — so a Reddit thread this tool surfaced could be re-fetched, verified, and cited
 * as fact. The claim has to be true for every platform the scan actually returns links from.
 */
describe('every scannable platform is a social host, so its links can never be cited', () => {
  it('covers the platforms the scan returns links from', () => {
    for (const p of SCAN_PLATFORMS) {
      const spec = SCAN_PLATFORM_SPECS[p]
      if (spec.unreadable) continue
      for (const host of spec.hosts) {
        expect(isSocialHost(`https://${host}/some/post/123`), `${p}: ${host}`).toBe(true)
        expect(isSocialHost(`https://www.${host}/some/post/123`), `${p}: www.${host}`).toBe(true)
      }
    }
  })

  it('treats a real Reddit thread as social', () => {
    expect(isSocialHost('https://www.reddit.com/r/CryptoCurrency/comments/1vyrmtf/revolut/')).toBe(true)
  })

  /** The negative control the list's own docblock names — a news host must never be caught. */
  it('does not over-block a legitimate news host', () => {
    expect(isSocialHost('https://www.reuters.com/world/some-story')).toBe(false)
    expect(isSocialHost('https://gulfnews.com/uae/story')).toBe(false)
  })
})

describe('platform table — kill-or-keep recorded, not guessed', () => {
  /**
   * X and Reddit only — Andre's call, 2026-09-03. TikTok and Instagram cannot be read at all;
   * LinkedIn measurably could, but answered inconsistently (five topics one day, nothing the next)
   * and could not be held to a recent window, so months-old posts read as current conversation.
   */
  it('scans X and Reddit, and nothing else', () => {
    const scannable = SCAN_PLATFORMS.filter((p) => !SCAN_PLATFORM_SPECS[p].unreadable)
    expect(scannable).toEqual(['x', 'reddit'])
  })

  it('refuses the other three by name, each with its own reason', () => {
    const refused = SCAN_PLATFORMS.filter((p) => Boolean(SCAN_PLATFORM_SPECS[p].unreadable))
    expect(refused).toEqual(['linkedin', 'tiktok', 'instagram'])
  })

  /**
   * TikTok and Instagram stay in the enum on purpose. Removing them would leave the model to answer
   * "can you check TikTok?" from memory — a guess — instead of from a fact the tool returned.
   */
  it('still offers every refused platform, each carrying its own reason', () => {
    for (const p of ['linkedin', 'tiktok', 'instagram'] as const) {
      expect(SCAN_PLATFORMS).toContain(p)
      expect(SCAN_PLATFORM_SPECS[p].unreadable!.length).toBeGreaterThan(40)
    }
    // The two refusals are NOT the same claim: TikTok's search genuinely returns nothing usable,
    // LinkedIn's works and is declined on evidence. Collapsing them would make the agent tell a
    // client something false about a platform we simply chose not to trust.
    expect(SCAN_PLATFORM_SPECS.tiktok.unreadable).toMatch(/cannot be searched/i)
    expect(SCAN_PLATFORM_SPECS.tiktok.unreadable).toMatch(/measured check/i)
    expect(SCAN_PLATFORM_SPECS.linkedin.unreadable).toMatch(/inconsistent/i)
    expect(SCAN_PLATFORM_SPECS.linkedin.unreadable).not.toMatch(/cannot be searched/i)

    /**
     * ⚠ And neither social refusal may say the platform cannot be READ.
     *
     * It said exactly that until 2026-09-10, and ENG-594 had made it false — the watch list reads
     * named Instagram and TikTok accounts every morning. On the card's receipt the two sentences
     * appeared four lines apart and contradicted each other. The narrower claim is the true one.
     */
    for (const p of ['tiktok', 'instagram'] as const) {
      expect(SCAN_PLATFORM_SPECS[p].unreadable).not.toMatch(/cannot be read/i)
      expect(SCAN_PLATFORM_SPECS[p].unreadable).toMatch(/watch list/i)
    }
  })

  /**
   * MEASURED: LinkedIn returned "late 2025–early 2026" content as current discussion. Only X can
   * bound the window server-side (`x_search_filter`), so only X may claim it does.
   */
  it('claims an enforced window only where the provider can enforce one', () => {
    expect(SCAN_PLATFORM_SPECS.x.windowEnforced).toBe(true)
    expect(SCAN_PLATFORM_SPECS.reddit.windowEnforced).toBe(false)
    expect(SCAN_PLATFORM_SPECS.linkedin.windowEnforced).toBe(false)
  })
})

describe('the scan prompt', () => {
  it('names the window and licenses an empty answer', () => {
    const prompt = buildScanSystemPrompt(xSpec)
    expect(prompt).toContain(`${SCAN_WINDOW_HOURS} hours`)
    expect(prompt).toContain('{"topics":[]}')
    expect(prompt).toMatch(/never pad the list/i)
  })

  /** ENG-335 R2's scar: the model must never write a date into a search. */
  it('forbids the model from writing a date into the topic', () => {
    expect(buildScanSystemPrompt(xSpec)).toMatch(/never put a year or a date/i)
  })
})

describe('registration — discovery that cannot masquerade as research', () => {
  it('is registered, available to every workspace, and refused to unattended runs', () => {
    expect(EXPECTED_AGENT_TOOLS).toContain('scan_trending')
    const reg = getAgentToolRegistration('scan_trending')

    expect(reg).toBeDefined()
    // Andre 2026-09-04: every workspace, current AND future. `gated` would mean per-workspace
    // allow-lists, and those REPLACE the default set — freezing each one against future tools.
    expect(reg!.availability).toBe('default')
    // Still never offered to a cron: a scan proposes work to a human.
    expect(reg!.headless).toBe('forbidden')
    // The credit is taken before the vendor call, so the run must be replay-safe: a durable
    // operation is what stops a replay charging twice for one question.
    expect(reg!.operationKeys).toEqual(['scan_social'])
    expect(reg!.retry).toBe('proven_pre_submit_only')
  })

  /**
   * The issue's structural requirement: a scan result carries no article id and no source URLs, so
   * it cannot be handed to generation as though it were research. Asserted against BOTH contract
   * layers, because a field present in only one is deleted before the model ever sees it.
   */
  it('cannot carry an article id or a source list through either contract layer', () => {
    const payload = {
      success: true,
      data: {
        status: 'found',
        platform: 'x',
        platform_label: 'X',
        window_hours: SCAN_WINDOW_HOURS,
        window_enforced: true,
        topics: [{
          rank: 1,
          topic: 'UAE open finance licensing',
          why_trending: 'why',
          traction: 'low',
          discussion_links: ['https://x.com/a/status/1'],
          // Smuggling attempts — neither layer may let these through.
          article_id: '11111111-1111-4111-8111-111111111111',
          source_urls: ['https://reuters.com/x'],
        }],
        subject_scanned: 'UAE open finance',
        subject_source: 'operator',
        beat: 'banking, fintech',
        off_beat: false,
        note: 'leads',
        article_id: '11111111-1111-4111-8111-111111111111',
        source_urls: ['https://reuters.com/x'],
      },
    }

    const safe = TOOL_SAFE_OUTPUT_CONTRACTS.scan_trending

    // The strict layer REFUSES the smuggled fields outright rather than quietly dropping them.
    expect(safe.safeOutputSchema.safeParse(payload).success).toBe(false)

    // The projection layer strips them, at both the result and the per-topic level.
    const projected = safe.projectionSchema.parse(payload) as { data: Record<string, unknown> }
    const data = projected.data
    const first = (data.topics as Record<string, unknown>[])[0]

    expect(TOOL_OUTPUT_SCHEMAS.scan_trending.safeParse(payload).success).toBe(true)
    expect(data).not.toHaveProperty('article_id')
    expect(data).not.toHaveProperty('source_urls')
    expect(first).not.toHaveProperty('article_id')
    expect(first).not.toHaveProperty('source_urls')
    expect(first.discussion_links).toEqual(['https://x.com/a/status/1'])

    // …and what survives still round-trips through the strict layer.
    expect(safe.safeOutputSchema.safeParse(projected).success).toBe(true)
  })

  it('states in the result that these are leads and cannot be cited', () => {
    const reg = getAgentToolRegistration('scan_trending')
    expect(reg!.description).toMatch(/leads/i)
    expect(reg!.description).toMatch(/no article_id/i)
  })
})

describe('the chat step line tells the honest empties apart', () => {
  it('names the outcome rather than rendering a bare platform', () => {
    const of = (data: unknown) => scanStatusFromToolResult({ success: true, data })

    expect(of({ status: 'platform_unreadable', topics: [] })).toBe('cannot be read')
    expect(of({ status: 'nothing_found', topics: [] })).toBe('nothing found')
    expect(of({ status: 'uncorroborated', topics: [] })).toBe('found, but unverifiable')
    expect(of({ status: 'found', topics: [{}] })).toBe('1 lead')
    expect(of({ status: 'found', topics: [{}, {}, {}] })).toBe('3 leads')
    expect(of(undefined)).toBeUndefined()
    expect(scanStatusFromToolResult(undefined)).toBeUndefined()
  })

  it('never renders "nothing found" for a scan that actually found things', () => {
    expect(scanStatusFromToolResult({ success: true, data: { status: 'uncorroborated', topics: [] } }))
      .not.toBe('nothing found')
  })

  it('reads the enveloped shape the executor actually returns', () => {
    expect(toolStepDetail('scan_trending', { platform: 'x' }, {
      success: true,
      data: { status: 'found', topics: [{}, {}] },
    })).toBe('x · 2 leads')

    expect(toolStepDetail('scan_trending', { platform: 'tiktok' }, {
      success: true,
      data: { status: 'platform_unreadable', topics: [] },
    })).toBe('tiktok · cannot be read')
  })
})

/**
 * Rollout is a REGISTRY decision, never a per-workspace one.
 *
 * `agent_config.enabledTools` REPLACES the default set rather than adding to it, so switching
 * workspaces on individually hands each a frozen snapshot of today's tools that can never pick up
 * tomorrow's. Fourteen workspaces were given such a list while this was being tested; all were
 * cleared when the tool went to `default`. If it ever needs narrowing again, change `availability`.
 */
describe('every workspace gets the scan, including ones that do not exist yet', () => {
  it('reaches a workspace with no agent_config at all', () => {
    // A brand-new workspace starts here — this IS the "future workspaces" case.
    expect(resolveEnabledTools({}).has('scan_trending')).toBe(true)
    expect(resolveEnabledTools(null).has('scan_trending')).toBe(true)
    expect(resolveEnabledTools(undefined).has('scan_trending')).toBe(true)
  })

  it('reaches a workspace whose enabledTools is an empty list', () => {
    // Two production workspaces are in exactly this state; an empty list means "use the defaults".
    expect(resolveEnabledTools({ enabledTools: [] }).has('scan_trending')).toBe(true)
  })

  it('is NOT among the gated tools any more', () => {
    expect(GATED_TOOLS).not.toContain('scan_trending')
    // publish_content still is — this change must not have widened anything else.
    expect(GATED_TOOLS).toContain('publish_content')
  })
})
