import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  derivePipelineContentClass,
  hasNonSocialSource,
  deriveMediaContentClass,
  type ContentClass,
} from '@/lib/content/content-class'
import { SOCIAL_HOST_SUFFIXES, isSocialHost } from '@/lib/net/social-hosts'

/**
 * U5 — every new content_outputs row carries an explicit content_class derived from SERVER state
 * (never source-array length), and every gate-read select actually selects the column so a missing
 * field can't silently fail the gate open.
 *
 * Two layers of test:
 *   1. Behavioural — the class-derivation logic for BOTH paths (pipeline research linkage + agent
 *      turn outcome), including the load-bearing "research-backed but empty → factual_unverified,
 *      NOT creative" case (AE6).
 *   2. Structural — read the actual write sites and gate-read selects and assert the column is
 *      present, so a missed insert site or a dropped select column fails the test instead of
 *      shipping a silent fail-open.
 */

// ─── 1. Pipeline path (automation / cron): class from the backing article's research linkage ───

describe('derivePipelineContentClass', () => {
  /**
   * ENG-336 — `library_url` gates exactly like `user_url`.
   *
   * The comment above RESEARCH_SOURCE_TYPES states the failure precisely: an UNREGISTERED
   * source_type takes the `creative` arm, so a research-backed run that ended with no surviving
   * sources would publish UNGATED, and the row would look perfectly normal while doing it. Adding a
   * value without registering it is therefore a silent fail-open — this is the test that makes the
   * pairing enforced rather than remembered.
   *
   * The empty-sources case is the load-bearing one. The `hasSources: true` case would pass for an
   * unregistered value too, so on its own it proves nothing.
   */
  it('classifies library_url with NO surviving sources as factual_unverified, never creative', () => {
    expect(derivePipelineContentClass('library_url', false)).toBe('factual_unverified')
  })

  it('classifies library_url identically to user_url in every arm', () => {
    for (const hasSources of [true, false]) {
      expect(derivePipelineContentClass('library_url', hasSources))
        .toBe(derivePipelineContentClass('user_url', hasSources))
    }
  })

  it('a research-backed run with sources present is factual', () => {
    // user_topic = a research_topic / search-wizard run; sources survived → factual.
    expect(derivePipelineContentClass('user_topic', true)).toBe('factual')
    expect(derivePipelineContentClass('user_search', true)).toBe('factual')
  })

  it('a run with no research (editorial feed / no linkage) is creative', () => {
    // Editorial feed article with no sources publishes freely, exactly as before this unit.
    expect(derivePipelineContentClass('editorial', false)).toBe('creative')
    expect(derivePipelineContentClass(null, false)).toBe('creative')
    expect(derivePipelineContentClass(undefined, false)).toBe('creative')
  })

  it('a research-backed run whose sources were all judged away is factual_unverified, NOT creative (AE6)', () => {
    // The block state the whole feature exists to catch: research ran (user_topic) and nothing
    // survived. This MUST NOT be creative (which would never gate) — it must block.
    expect(derivePipelineContentClass('user_topic', false)).toBe('factual_unverified')
    expect(derivePipelineContentClass('user_search', false)).toBe('factual_unverified')
    expect(derivePipelineContentClass('user_topic', false)).not.toBe('creative')

    // ENG-176 KTD19 — `user_url` (an operator pasted a link) is a research source type too. It was
    // registered in the same change that introduced it, because an UNregistered value takes the
    // `creative` arm below: a run whose pinned read produced nothing would publish UNGATED, which is
    // the fail-open this plan closes rather than one it may open.
    expect(derivePipelineContentClass('user_url', false)).toBe('factual_unverified')
    expect(derivePipelineContentClass('user_url', false)).not.toBe('creative')
    expect(derivePipelineContentClass('user_url', true)).toBe('factual')

    // The guard is non-vacuous: an unregistered value really does fall through to creative, so the
    // assertions above are testing registration and not merely the has-sources branch.
    expect(derivePipelineContentClass('some_future_type', false)).toBe('creative')
  })

  it('an editorial feed article carrying sources is still gated (factual), never dropped', () => {
    expect(derivePipelineContentClass('editorial', true)).toBe('factual')
  })
})

describe('ENG-893 — the brand\'s own copy (an operator_copy grounding article)', () => {
  it('is own_copy only when every specific claim in the draft was counted AND supported', () => {
    expect(derivePipelineContentClass('operator_copy', false, false, { unsupportedClaims: 0 })).toBe('own_copy')
    expect(derivePipelineContentClass('operator_copy', true, true, { unsupportedClaims: 0 })).toBe('own_copy')
  })

  it('a flagged claim, an uncounted draft, or social-only support needs a reviewer — never factual, never creative', () => {
    expect(derivePipelineContentClass('operator_copy', false, false, { unsupportedClaims: 3 })).toBe('own_copy_unsupported')
    expect(derivePipelineContentClass('operator_copy', false)).toBe('own_copy_unsupported')
    expect(derivePipelineContentClass('operator_copy', true, false, { unsupportedClaims: 0 })).toBe('own_copy_unsupported')
    for (const hasSources of [true, false]) {
      expect(derivePipelineContentClass('operator_copy', hasSources, true)).not.toBe('factual')
      expect(derivePipelineContentClass('operator_copy', hasSources, true)).not.toBe('creative')
    }
  })

  it('a claim count on any OTHER article changes nothing', () => {
    expect(derivePipelineContentClass('user_topic', false, undefined, { unsupportedClaims: 0 })).toBe('factual_unverified')
    expect(derivePipelineContentClass('editorial', false, undefined, { unsupportedClaims: 0 })).toBe('creative')
  })
})

// ─── 2. Agent media path: class from U10's server-side per-turn research outcome ───

describe('ENG-176 U8 — a social-only cited set cannot publish as verified fact', () => {
  const POST = { url: 'https://x.com/trq212/status/2080710971228918066' }
  const OTHER_POST = { url: 'https://www.instagram.com/p/ABC123/' }
  const ARTICLE = { url: 'https://www.reuters.com/world/story' }

  it('Covers AE8. a social-only cited set derives factual_unverified — and NEVER creative', () => {
    expect(hasNonSocialSource([POST])).toBe(false)
    expect(derivePipelineContentClass('user_url', true, hasNonSocialSource([POST]))).toBe(
      'factual_unverified',
    )
    // The fail-open direction, asserted explicitly: sources EXIST, they are just all posts, so
    // dropping to creative would publish it ungated.
    expect(derivePipelineContentClass('user_url', true, hasNonSocialSource([POST]))).not.toBe('creative')
  })

  it('two social posts from different platforms are still social-only', () => {
    expect(hasNonSocialSource([POST, OTHER_POST])).toBe(false)
    expect(derivePipelineContentClass('user_url', true, hasNonSocialSource([POST, OTHER_POST]))).toBe(
      'factual_unverified',
    )
  })

  it('Covers AE3. a post PLUS the non-social destination it linked derives factual', () => {
    // The one-hop follow (U3) usually satisfies corroboration for free, which is why the two units
    // land in the same PR.
    expect(hasNonSocialSource([POST, ARTICLE])).toBe(true)
    expect(derivePipelineContentClass('user_url', true, hasNonSocialSource([POST, ARTICLE]))).toBe('factual')
  })

  it('a social post plus a SEARCHED non-social source derives factual', () => {
    expect(derivePipelineContentClass('user_topic', true, hasNonSocialSource([POST, ARTICLE]))).toBe('factual')
  })

  it('a pasted news article ALONE derives factual — no corroboration required for non-social pastes', () => {
    // KTD8: a pasted news article is exactly as good a source as a searched one. Requiring
    // corroboration for it would make "write from this Reuters piece" harder than "research this
    // topic" — the wrong incentive, and it punishes the operator for being specific.
    expect(derivePipelineContentClass('user_url', true, hasNonSocialSource([ARTICLE]))).toBe('factual')
  })

  it('the pre-ENG-176 two-argument call shape is unchanged — omitted means "not evaluated"', () => {
    expect(derivePipelineContentClass('user_topic', true)).toBe('factual')
    expect(derivePipelineContentClass('user_url', true)).toBe('factual')
    expect(derivePipelineContentClass('editorial', false)).toBe('creative')
  })

  it('the host test and the search-path rejection read the SAME suffix list', () => {
    // One list, two questions. A host that one side calls social and the other does not is precisely
    // the gap either rule exists to close.
    for (const suffix of SOCIAL_HOST_SUFFIXES) {
      expect(hasNonSocialSource([{ url: `https://${suffix}/a` }]), suffix).toBe(false)
      expect(isSocialHost(`https://${suffix}/a`), suffix).toBe(true)
      // …and subdomains, via the same `.`-prefixed rule.
      expect(hasNonSocialSource([{ url: `https://m.${suffix}/a` }]), suffix).toBe(false)
    }
    // The negative control: a legitimate news host is never over-blocked.
    expect(hasNonSocialSource([{ url: 'https://reuters.com/a' }])).toBe(true)
    expect(isSocialHost('https://reuters.com/a')).toBe(false)
  })

  it('an unparseable url is not counted as a non-social source', () => {
    expect(hasNonSocialSource([{ url: 'not-a-url' }])).toBe(false)
    expect(hasNonSocialSource([{ url: null }])).toBe(false)
    expect(hasNonSocialSource([])).toBe(false)
  })
})

describe('deriveMediaContentClass', () => {
  it("outcome 'factual' → factual", () => {
    // researchDerived is always true when an outcome was recorded this turn.
    expect(deriveMediaContentClass('factual', true)).toBe('factual')
  })

  it("outcome 'unverified' → factual_unverified, never creative", () => {
    expect(deriveMediaContentClass('unverified', true)).toBe('factual_unverified')
    expect(deriveMediaContentClass('unverified', true)).not.toBe('creative')
  })

  it('a video produced with NO article_id in a research turn (outcome factual) is factual, not creative', () => {
    // The AE11-adjacent case: no article_id, but research ran this turn → server state wins.
    expect(deriveMediaContentClass('factual', true)).toBe('factual')
    expect(deriveMediaContentClass('factual', true)).not.toBe('creative')
  })

  it('no research this turn and no sources → creative', () => {
    expect(deriveMediaContentClass(null, false)).toBe('creative')
    expect(deriveMediaContentClass(undefined, false)).toBe('creative')
  })

  it('no research this turn but article-backed sources (cross-message) → factual, never a fail-open creative', () => {
    // researchDerived true via source presence in the same-turn-boundary fallback: mirror it so the
    // class never disagrees with research_derived in the fail-open direction.
    expect(deriveMediaContentClass(null, true)).toBe('factual')
  })

  it('the class value is never surfaced to the reader (R15 / AE5) — the derivations return only the internal enum', () => {
    // AE5: content_class is an internal enum, not reader-facing copy. The three values are the ONLY
    // outputs and none is a rendered string/caption fragment.
    const values: ContentClass[] = [
      derivePipelineContentClass('user_topic', true),
      derivePipelineContentClass('editorial', false),
      derivePipelineContentClass('user_topic', false),
      deriveMediaContentClass('factual', true),
      deriveMediaContentClass('unverified', true),
      deriveMediaContentClass(null, false),
    ]
    for (const v of values) {
      expect(['creative', 'factual', 'factual_unverified']).toContain(v)
    }
  })
})

// ─── 3. Structural: every content_outputs INSERT site sets content_class ───
//
// The U4 guard's INSERT arm rejects a client from fixing the class up after the fact, so a write site
// that FORGETS to set it cannot be patched later — it must be caught here. The two agent media-bridge
// inserts + the pipeline funnel are the sites that create rows carrying content_class.

const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

describe('every content_outputs insert site sets content_class', () => {
  it('media-bridge: both content_outputs inserts carry content_class', () => {
    const src = read('src/lib/agent/media-bridge.ts')
    // Isolate each `.from('content_outputs')\n.insert({ ... })` block and assert content_class is in it.
    const blocks = src.split(".from('content_outputs')").slice(1)
    const insertBlocks = blocks.filter((b) => b.trimStart().startsWith('.insert('))
    expect(insertBlocks.length, 'expected two content_outputs inserts in media-bridge').toBe(2)
    for (const block of insertBlocks) {
      // Look only at the insert payload (up to its closing `.select('id')`).
      const payload = block.split(".select('id')")[0]
      expect(payload, 'a media-bridge content_outputs insert is missing content_class').toContain('content_class')
    }
  })

  it('pipeline funnel: the shared insertPayload sets content_class from research linkage', () => {
    const src = read('src/lib/automation/pipeline.ts')
    expect(src).toContain('insertPayload.content_class = derivePipelineContentClass(')
  })
})

// ─── 4. Structural: every gate-read select includes content_class ───
//
// A column missing from a .select() arrives as undefined → reads as NULL → grandfathered → fail-open
// of the gate being added. Each publish/gate select must name content_class (or select '*').

describe('every gate-read select includes content_class', () => {
  /**
   * ⚠ DO NOT ADD `article_requirements_status` / `article_requirements_check` — OR ENG-371's
   * `writing_rule_status` / `writing_rule_check` — TO THIS LIST'S RULE.
   *
   * ENG-326's two columns look like these (server-managed, written by the same pipeline insert,
   * guarded by the same trigger) and carry the OPPOSITE instruction: `repair_failed` means a piece
   * shipped with a known structure violation and a human should read it (KD3, R8, KTD3). No publish
   * surface may read them — there is no clearance path, so a refusal on this flag could never be
   * cleared, and a piece that is fine to publish would be stuck for good.
   *
   * ENG-371's pair carries the identical instruction: `flagged` means a piece shipped breaching a
   * cap or source minimum its client confirmed, and asks a human to look (R4, KTD1). Same table,
   * same insert, same trigger, opposite rule.
   *
   * `__tests__/api/content-feed/requirements-flag.test.ts` asserts the inverse of this suite for
   * both pairs: that no gate-read file names them at all.
   */
  const gateReadFiles = [
    'src/lib/social/verify-ownership.ts', // social/post + x + all three linkedin routes
    'src/lib/agent/agent-tools.ts', // executePublishContent gate select
    'src/app/api/content-feed/[id]/publish/route.ts',
    'src/app/api/social/wordpress/publish/route.ts', // selects '*'
  ]

  it('each file selecting content_outputs for a publish decision names content_class (or selects *)', () => {
    for (const rel of gateReadFiles) {
      const src = read(rel)
      // Every content_outputs select in a gate-read file must either name content_class or be a `*`.
      const selectsStar = /\.select\(\s*['"`]\*['"`]\s*\)/.test(src)
      const namesClass = src.includes('content_class')
      expect(
        selectsStar || namesClass,
        `${rel} selects content_outputs for a gate decision but does not include content_class`,
      ).toBe(true)
    }
  })

  it('the agent publish-gate select carries the load-bearing gate columns', () => {
    // The publish-gate select in agent-tools.ts must name both class-gate columns the U7 gate needs:
    // content_class (the predicate) AND created_at (the time-bounded grandfather). Assert their
    // presence in an executePublishContent-context select rather than pinning the exact field list —
    // other units legitimately add fields (U8 added `content` for the claim check), and a rigid
    // exact-string match would break on a benign addition while a real dropped column is what matters.
    const src = read('src/lib/agent/agent-tools.ts')
    const gateSelect = src
      .split('\n')
      .find((l) => l.includes('.select(') && l.includes('research_derived') && l.includes('client_workspace_id'))
    expect(gateSelect, 'no executePublishContent gate select found in agent-tools.ts').toBeTruthy()
    expect(gateSelect, 'publish-gate select must name content_class (the U7 predicate)').toContain('content_class')
    expect(gateSelect, 'publish-gate select must name created_at (the grandfather boundary)').toContain('created_at')
  })

  it('verify-ownership (the 5-surface shared select) names content_class', () => {
    const src = read('src/lib/social/verify-ownership.ts')
    expect(src).toContain('content_class')
  })
})

// ── Review round: the SECOND derivation path had to learn the same rule ──────────────────────────

/**
 * `deriveMediaContentClass` reads the per-turn research OUTCOME, not the persisted sources, so U8's
 * social-only rule reaches it only if `executeResearchTopic` records `'unverified'`. It recorded
 * `'factual'` unconditionally, which meant "paste a post, then make a video about it" wrote
 * `content_class: 'factual'` and published as verified fact — the gate U8 exists to close, bypassed
 * on the one surface where the operator is least likely to re-read the sources.
 *
 * These are STRUCTURAL: they read the executor's real source, because the behavioural half needs the
 * whole agent-tool stack and the property that actually matters is "this call site branches on
 * `unverified_reason` at all".
 */
describe('ENG-176 U8 — the agent MEDIA path derives factual_unverified for a social-only turn', () => {
  const agentTools = readFileSync(join(process.cwd(), 'src/lib/agent/agent-tools.ts'), 'utf8')

  it('executeResearchTopic branches the turn outcome on unverified_reason', () => {
    // The exact fail-open: an unconditional `outcome = 'factual'` right after a successful research.
    expect(agentTools).toMatch(/unverified_reason === 'social_only'/)
    expect(agentTools).toMatch(/context\.research\.outcome = 'unverified'/)
  })

  it('the outcome the executor records maps to factual_unverified, never factual or creative', () => {
    expect(deriveMediaContentClass('unverified', true)).toBe('factual_unverified')
    expect(deriveMediaContentClass('unverified', true)).not.toBe('factual')
    expect(deriveMediaContentClass('unverified', true)).not.toBe('creative')
  })

  it('both derivation paths answer the same way for a social-only set', () => {
    const socialOnly = [{ url: 'https://x.com/someone/status/1' }]
    // Pipeline path — recomputed from the persisted sources.
    expect(derivePipelineContentClass('user_url', true, hasNonSocialSource(socialOnly))).toBe(
      'factual_unverified',
    )
    // And the positive control, so the assertion above is not passing on argument order alone.
    expect(
      derivePipelineContentClass('user_url', true, hasNonSocialSource([{ url: 'https://reuters.com/a' }])),
    ).toBe('factual')
    // Media path — via the per-turn outcome the executor now records for the same situation.
    expect(deriveMediaContentClass('unverified', true)).toBe('factual_unverified')
  })

  it("'factual' stays sticky — an earlier corroborated research is not downgraded by a later social-only one", () => {
    // The guard is `context.research.outcome !== 'factual'`, mirroring the no_survivors arm above it,
    // because a media write may reuse the EARLIER article's id.
    expect(agentTools).toMatch(/else if \(context\.research\.outcome !== 'factual'\)/)
  })
})

// ── Review round: one predicate, called rather than mirrored ─────────────────────────────────────

describe('ENG-176 — the early social-only warning uses the gate’s own predicate', () => {
  const researchTopic = readFileSync(join(process.cwd(), 'src/lib/ai/research-topic.ts'), 'utf8')

  it('research-topic.ts calls hasNonSocialSource instead of re-deriving it', () => {
    expect(researchTopic).toMatch(/hasNonSocialSource\(/)
    // The mirrored copy read `!isSocialHost(u)` directly, which answers "not social" for an
    // unparseable URL — so a garbage entry counted as corroboration in the warning while the gate
    // (via `isCorroboratingUrl`) refused it. Two answers to one question.
    expect(researchTopic).not.toMatch(/!isSocialHost\(u\)/)
  })

  it('the predicate refuses an unparseable url as corroboration', () => {
    expect(hasNonSocialSource([{ url: 'not-a-url' }])).toBe(false)
    expect(hasNonSocialSource([{ url: 'https://reuters.com/a' }])).toBe(true)
  })
})

// ── ENG-298 R3 (AE2/AE3) — the provenance inheritance that ALREADY works, pinned ────────────────

/**
 * R3 exists because ENG-298 changes availability, not provenance: the text funnel and the media
 * bridge already derive an output's sources and class from the backing article. Nothing here is a
 * new behaviour — these are the pins that make a silent regression fail a test instead of shipping
 * a `creative` piece built from a sourced article, which would reopen the hole from the other end.
 */
describe('ENG-298 R3 — article provenance inherits onto the output', () => {
  const pipeline = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
  const mediaBridgeCallers = readFileSync(join(process.cwd(), 'src/lib/agent/agent-tools.ts'), 'utf8')
  const singleSceneSubmitter = readFileSync(join(process.cwd(), 'src/lib/agent/video/submit-single-scene.ts'), 'utf8')

  it('AE2: a sourced editorial article classes factual, not creative', () => {
    expect(derivePipelineContentClass('editorial', true, true)).toBe('factual')
    // The other half of the same fact: strip the sources and it drops back to the ungated class.
    // That is what makes cutting AVAILABILITY (R1/R2/R7) the load-bearing fix rather than the class.
    expect(derivePipelineContentClass('editorial', false)).toBe('creative')
  })

  it('AE2: the text funnel copies the backing article’s sources onto the output row', () => {
    // ONE array, read once from `news.sources` and written to `content_outputs.sources` — the same
    // array the class derivation and the publish gate then see. A second read here is how the
    // writer and the gate end up judging different sets (ENG-170).
    expect(pipeline).toMatch(/let provenanceSources = normalizeSources\(news\?\.sources\)/)
    expect(pipeline).toMatch(/insertPayload\.sources = provenanceSources/)
    expect(pipeline).toMatch(/insertPayload\.research_derived = provenanceSources\.length > 0/)
  })

  it('AE2: the funnel derives content_class from the article’s source_type and that same array', () => {
    const funnel = pipeline.split('insertPayload.content_class = derivePipelineContentClass(')[1]
    expect(funnel).toBeDefined()
    const args = funnel.split('\n  )')[0]
    expect(args).toMatch(/source_type/)
    expect(args).toMatch(/provenanceSources\.length > 0/)
    expect(args).toMatch(/hasNonSocialSource\(provenanceSources\)/)
  })

  it('AE3: the media path threads the resolved sources and class into the bridge insert', () => {
    // The active video path passes what resolveArticleSources returned into its submitter, and the
    // submitter forwards those same values into the workspace bridge. Pin both hops so moving the
    // bridge out of agent-tools cannot silently weaken the provenance check.
    const submitCall = mediaBridgeCallers.split('submitSingleScene({')[1]
    expect(submitCall).toBeDefined()
    const submitPayload = submitCall.split('})')[0]
    expect(submitPayload).toMatch(/sources: provSources/)
    expect(submitPayload).toMatch(/contentClass/)

    const bridgeCall = singleSceneSubmitter.split('linkGenerationToWorkspace({')[1]
    expect(bridgeCall).toBeDefined()
    const bridgePayload = bridgeCall.split('})')[0]
    expect(bridgePayload).toMatch(/sources/)
    expect(bridgePayload).toMatch(/contentClass/)
  })
})
