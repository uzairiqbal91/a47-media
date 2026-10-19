import { describe, it, expect, vi } from 'vitest'
import {
  applyCaptionSources,
  sourcesGateReason,
  CONTENT_CLASS_MIGRATION_TS,
  type SourcedOutput,
} from './publish-sources'

const SOURCES = [
  { url: 'https://reuters.com/a', source_name: 'Reuters' },
  { url: 'https://bloomberg.com/b', source_name: 'Bloomberg' },
]

// Grandfather boundary fixtures (KTD6): the gate reads `created_at` against CONTENT_CLASS_MIGRATION_TS.
const BEFORE_MIGRATION = new Date(Date.parse(CONTENT_CLASS_MIGRATION_TS) - 86_400_000).toISOString()
const AFTER_MIGRATION = new Date(Date.parse(CONTENT_CLASS_MIGRATION_TS) + 86_400_000).toISOString()

// ─── The operator's per-post opt-out ───
//
// Sources ship by DEFAULT — every existing caller passes no options and must be unchanged. The
// composer's checkbox is the only thing that turns them off, and only for that one post. The line
// this draws: opting out changes what the caption SAYS; it never changes what may be published.
describe('applyCaptionSources — includeSources: false', () => {
  it('omits the block and reports the omission, leaving the caption byte-identical', () => {
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: SOURCES }
    const r = applyCaptionSources(out, 'body', 'linkedin', { includeSources: false })
    expect(r).toEqual({ caption: 'body', blocked: false, omittedSources: true })
  })

  it('still appends when the option is omitted — the four legacy post routes pass nothing', () => {
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: SOURCES }
    expect(applyCaptionSources(out, 'body', 'linkedin').caption).toContain('Sources:')
    expect(applyCaptionSources(out, 'body', 'linkedin', {}).caption).toContain('Sources:')
    // An explicit true is the same thing said out loud.
    expect(applyCaptionSources(out, 'body', 'linkedin', { includeSources: true }).caption).toContain('Sources:')
  })

  it('does NOT unblock content that was researched but never verified', () => {
    // The whole point of the line. `factual_unverified` says the CLAIMS could not be substantiated —
    // a statement about the content, not about the citation — so a compose-box checkbox must not
    // launder it into a publishable post.
    const out: SourcedOutput = { content_class: 'factual_unverified', research_derived: true, sources: SOURCES }
    const r = applyCaptionSources(out, 'body', 'linkedin', { includeSources: false })
    expect(r.blocked).toBe(true)
    expect(r.omittedSources).toBeUndefined()
  })

  it('does NOT unblock an unclassified row created after the classification rolled out', () => {
    const out: SourcedOutput = { content_class: null, created_at: AFTER_MIGRATION, sources: SOURCES }
    expect(applyCaptionSources(out, 'body', 'linkedin', { includeSources: false }).blocked).toBe(true)
  })

  it('publishes a research piece that has no sources at all, rather than refusing over an absent block', () => {
    // The empty-sources refusal exists to stop research content shipping uncited BY ACCIDENT.
    // With the box deliberately unticked there is nothing left for it to protect, and raising it
    // would only block the operator over text they already said they did not want.
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: [] }
    expect(applyCaptionSources(out, 'body', 'linkedin').blocked).toBe(true)
    const r = applyCaptionSources(out, 'body', 'linkedin', { includeSources: false })
    expect(r.blocked).toBe(false)
    expect(r.omittedSources).toBe(true)
  })

  it('leaves creative content alone — there was never a block to omit', () => {
    const out: SourcedOutput = { content_class: 'creative', sources: SOURCES }
    const r = applyCaptionSources(out, 'my caption', 'x', { includeSources: false })
    expect(r).toEqual({ caption: 'my caption', blocked: false })
    expect(r.omittedSources).toBeUndefined()
  })
})

// ─── applyCaptionSources — caption emission per class ───
describe('applyCaptionSources', () => {
  it('creative → publishes with NOTHING appended (AE5)', () => {
    const out: SourcedOutput = { content_class: 'creative', sources: SOURCES }
    const r = applyCaptionSources(out, 'my caption', 'x')
    expect(r).toEqual({ caption: 'my caption', blocked: false })
  })

  it('factual text output → appends the compact publisher line, not the full URL list', () => {
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: SOURCES }
    const r = applyCaptionSources(out, 'body', 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption).toBe('body\n\nSources: reuters.com | bloomberg.com')
    // The caption names the publishers; it no longer carries the article URLs. The full numbered
    // footnote still ships on the STORY BODY (formatSourceFootnote) — this is the social caption.
    expect(r.caption).not.toContain('https://reuters.com/a')
  })

  it('factual non-text (carousel) → appends a compact caption block', () => {
    const out: SourcedOutput = { content_class: 'factual', sources: SOURCES, carousel_copy: { caption: 'x' } }
    const r = applyCaptionSources(out, 'promo caption', 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption.startsWith('promo caption')).toBe(true)
    expect(r.caption).toContain('Sources:')
  })

  it('factual → attaches EXACTLY the row sources (AE2: only survivors appear, nothing else)', () => {
    // The row's `sources` are already only the survivors from U3; assert the append uses exactly them.
    const survivorOnly = [{ url: 'https://reuters.com/a', source_name: 'Reuters' }]
    const rejected = 'https://tabloid.example/fake'
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: survivorOnly }
    const r = applyCaptionSources(out, 'body', 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption).toContain('Sources: reuters.com')
    expect(r.caption).not.toContain('bloomberg.com') // a source NOT on the row never appears
    expect(r.caption).not.toContain('tabloid.example')
    expect(r.caption).not.toContain(rejected)
  })

  it('factual video on X → appends the publisher line when it fits', () => {
    const out: SourcedOutput = { content_class: 'factual', sources: SOURCES, video_url: 'https://cdn/v.mp4' }
    const base = 'a'.repeat(200)
    const r = applyCaptionSources(out, base, 'x')
    expect(r.blocked).toBe(false)
    expect(r.caption).toContain('Sources: reuters.com')
    expect(r.caption).not.toContain('https://reuters.com/a')
  })

  it('uses X URL weighting when checking whether the publisher line fits', () => {
    const out: SourcedOutput = { content_class: 'factual', sources: SOURCES, video_url: 'https://cdn/v.mp4' }
    const r = applyCaptionSources(out, 'a'.repeat(230), 'x')

    expect(r.blocked).toBe(true)
    expect(r.caption).toBe('a'.repeat(230))
  })

  it('budgets X source space with X URL weighting rather than raw string length', () => {
    const out: SourcedOutput = { content_class: 'factual', sources: SOURCES, video_url: 'https://cdn/v.mp4' }
    const base = `Read https://example.com/${'a'.repeat(500)}`
    const r = applyCaptionSources(out, base, 'x')

    expect(r.blocked).toBe(false)
    expect(r.caption).toContain('Sources:')
  })

  it('factual non-text → blocks when no sources fit the caption', () => {
    const out: SourcedOutput = { content_class: 'factual', sources: SOURCES, audio_file: { file_url: 'u' } }
    const base = 'a'.repeat(279)
    const r = applyCaptionSources(out, base, 'x')
    expect(r.blocked).toBe(true)
    expect(r.reason).toBeTruthy()
  })

  it('factual with an EMPTY source set → refused (AE6), not read as creative', () => {
    const out: SourcedOutput = { content_class: 'factual', sources: [] }
    const r = applyCaptionSources(out, 'body', 'linkedin')
    expect(r.blocked).toBe(true)
    expect(r.reason).toBeTruthy()
  })

  it('factual_unverified → ALWAYS blocked, even with sources present', () => {
    const out: SourcedOutput = { content_class: 'factual_unverified', sources: SOURCES }
    const r = applyCaptionSources(out, 'body', 'linkedin')
    expect(r.blocked).toBe(true)
    expect(r.reason).toBeTruthy()
    // Nothing is appended to a blocked caption.
    expect(r.caption).toBe('body')
  })

  it('factual → replaces OUR structural footnote with the publisher line rather than stacking both', () => {
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: SOURCES }
    const withFootnote = 'body\n\n---\nSources:\n1. Reuters — https://reuters.com/a\n2. Bloomberg — https://bloomberg.com/b'
    const r = applyCaptionSources(out, withFootnote, 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption).toBe('body\n\nSources: reuters.com | bloomberg.com')
  })

  it('factual → does not double-append when the caption already carries OUR exact publisher line', () => {
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: SOURCES }
    const already = 'body\n\nSources: reuters.com | bloomberg.com'
    const r = applyCaptionSources(out, already, 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption).toBe(already)
  })

  it('factual → a fabricated bare "Sources:" line does NOT suppress the real verified footnote', () => {
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: SOURCES }
    const r = applyCaptionSources(out, 'body\n\nSources: reuters.com', 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption.startsWith('body\n\nSources: reuters.com')).toBe(true)
    expect(r.caption).toBe('body\n\nSources: reuters.com\n\nSources: reuters.com | bloomberg.com')
  })

  it('factual → a fabricated structural marker does NOT suppress the exact verified footnote', () => {
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: SOURCES }
    const r = applyCaptionSources(out, 'body\n\n---\nSources:', 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption).toBe('body\n\n---\nSources:\n\nSources: reuters.com | bloomberg.com')
  })

  // ── NULL class → time-bounded grandfather (KTD6) ──
  describe('NULL content_class grandfather', () => {
    it('pre-migration NULL + research_derived=false → publishes untouched (legacy creative)', () => {
      const out: SourcedOutput = { content_class: null, research_derived: false, sources: SOURCES, created_at: BEFORE_MIGRATION }
      const r = applyCaptionSources(out, 'legacy caption', 'x')
      expect(r).toEqual({ caption: 'legacy caption', blocked: false })
    })

    it('pre-migration NULL + research_derived=true + sources → appends (legacy needs-sources)', () => {
      const out: SourcedOutput = { content_class: null, research_derived: true, sources: SOURCES, created_at: BEFORE_MIGRATION }
      const r = applyCaptionSources(out, 'body', 'linkedin')
      expect(r.blocked).toBe(false)
      expect(r.caption).toContain('Sources: reuters.com | bloomberg.com')
    })

    it('pre-migration NULL + research_derived=true + NO sources → blocked (legacy)', () => {
      const out: SourcedOutput = { content_class: null, research_derived: true, sources: [], created_at: BEFORE_MIGRATION }
      const r = applyCaptionSources(out, 'body', 'linkedin')
      expect(r.blocked).toBe(true)
    })

    it('AT/AFTER-migration NULL → refused (AE13: a client-minted post-migration NULL is not grandfathered)', () => {
      const out: SourcedOutput = { content_class: null, research_derived: false, sources: SOURCES, created_at: AFTER_MIGRATION }
      const r = applyCaptionSources(out, 'sneaky caption', 'x')
      expect(r.blocked).toBe(true)
      expect(r.reason).toBeTruthy()
      expect(r.caption).toBe('sneaky caption')
    })

    it('NULL with MISSING created_at → refused (fail closed)', () => {
      const out: SourcedOutput = { content_class: null, research_derived: false, sources: SOURCES }
      const r = applyCaptionSources(out, 'caption', 'x')
      expect(r.blocked).toBe(true)
    })

    it('NULL with UNPARSEABLE created_at → refused (fail closed)', () => {
      const out: SourcedOutput = { content_class: null, research_derived: false, sources: SOURCES, created_at: 'not-a-date' }
      const r = applyCaptionSources(out, 'caption', 'x')
      expect(r.blocked).toBe(true)
    })
  })
})

// ─── sourcesGateReason — existence gate for the queue/dry-run paths ───
describe('sourcesGateReason', () => {
  it('creative → null (publishes)', () => {
    expect(sourcesGateReason({ content_class: 'creative' })).toBeNull()
    expect(sourcesGateReason({ content_class: 'creative', sources: [] })).toBeNull()
  })

  it('factual with sources → null', () => {
    expect(sourcesGateReason({ content_class: 'factual', sources: SOURCES })).toBeNull()
  })

  it('factual with no sources → reason (AE6)', () => {
    expect(sourcesGateReason({ content_class: 'factual', sources: [] })).toBeTruthy()
    expect(sourcesGateReason({ content_class: 'factual' })).toBeTruthy()
  })

  it('factual_unverified → reason, ALWAYS (even with sources)', () => {
    expect(sourcesGateReason({ content_class: 'factual_unverified', sources: SOURCES })).toBeTruthy()
    expect(sourcesGateReason({ content_class: 'factual_unverified', sources: [] })).toBeTruthy()
  })

  it('pre-migration NULL → legacy research_derived behavior', () => {
    expect(sourcesGateReason({ content_class: null, research_derived: false, created_at: BEFORE_MIGRATION })).toBeNull()
    expect(sourcesGateReason({ content_class: null, research_derived: true, sources: SOURCES, created_at: BEFORE_MIGRATION })).toBeNull()
    expect(sourcesGateReason({ content_class: null, research_derived: true, sources: [], created_at: BEFORE_MIGRATION })).toBeTruthy()
  })

  it('post-migration NULL → reason (AE13)', () => {
    expect(sourcesGateReason({ content_class: null, research_derived: false, created_at: AFTER_MIGRATION })).toBeTruthy()
  })

  it('NULL with missing/unparseable created_at → reason (fail closed)', () => {
    expect(sourcesGateReason({ content_class: null, research_derived: false })).toBeTruthy()
    expect(sourcesGateReason({ content_class: null, research_derived: false, created_at: 'nope' })).toBeTruthy()
  })
})

// ─── ENG-893 — the brand's own copy: cite what research found, need nothing when it found nothing ───
describe('own_copy / own_copy_unsupported', () => {
  for (const contentClass of ['own_copy', 'own_copy_unsupported'] as const) {
    it(`${contentClass} with no sources → publishes untouched, never refused for sources`, () => {
      const out: SourcedOutput = { content_class: contentClass, sources: [], carousel_copy: { caption: 'x' } }
      expect(sourcesGateReason(out)).toBeNull()
      expect(applyCaptionSources(out, 'our own take', 'instagram')).toEqual({ caption: 'our own take', blocked: false })
    })

    it(`${contentClass} with supporting sources → they ship, exactly as a factual piece's do`, () => {
      const out: SourcedOutput = { content_class: contentClass, sources: SOURCES, carousel_copy: { caption: 'x' } }
      expect(sourcesGateReason(out)).toBeNull()
      const r = applyCaptionSources(out, 'our own take', 'linkedin')
      expect(r.blocked).toBe(false)
      expect(r.caption).toContain('Sources:')
      expect(r.caption).toBe(applyCaptionSources({ ...out, content_class: 'factual' }, 'our own take', 'linkedin').caption)
    })
  }

  it('a client cannot reach this arm: the class is server-managed and an unknown value still fails closed', () => {
    expect(sourcesGateReason({ content_class: 'opinion' as never, created_at: AFTER_MIGRATION })).toBeTruthy()
  })
})

// ─── Unparseable boundary env → fail CLOSED (no NaN grandfather) ───
// A typo'd CONTENT_CLASS_MIGRATION_TS makes Date.parse → NaN. A NaN right-hand side would make the
// gate's `rowTs >= NaN` comparison ALWAYS false, silently grandfathering EVERY NULL-class row
// (fail-open). The gate must instead fail CLOSED on a non-finite boundary — block every NULL-class
// row, even one with an ancient created_at — and log loudly. Re-imported with a stubbed env.
describe('unparseable CONTENT_CLASS_MIGRATION_TS → fail closed', () => {
  it('blocks a NULL-class row (even with an old, otherwise-grandfatherable created_at) when the boundary env is garbage', async () => {
    vi.resetModules()
    vi.stubEnv('CONTENT_CLASS_MIGRATION_TS', 'not-a-real-timestamp')
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const mod = await import('./publish-sources')
      // Loud misconfig signal fired at module load.
      expect(errSpy).toHaveBeenCalled()
      // A NULL-class row that, under a VALID boundary + this pre-migration created_at, would publish
      // freely. With an unparseable boundary it must be REFUSED (fail closed), not grandfathered.
      const out = {
        content_class: null,
        research_derived: false,
        sources: SOURCES,
        created_at: '2020-01-01T00:00:00Z',
      }
      expect(mod.applyCaptionSources(out, 'sneaky caption', 'x').blocked).toBe(true)
      expect(mod.sourcesGateReason(out)).toBeTruthy()
    } finally {
      errSpy.mockRestore()
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })
})

// ─── Whitespace on the boundary env must not fail the gate closed (ENG-175) ───
// `Date.parse('2026-07-24T13:45:00.000Z\n')` is NaN — and a trailing newline is exactly what a
// `printf`-less `vercel env add` or a dashboard paste produces. Untrimmed, one invisible character
// routes every NULL-class row down the fail-CLOSED path above: not a security hole, but a
// self-inflicted outage. The env value is trimmed before parsing.
describe('CONTENT_CLASS_MIGRATION_TS whitespace tolerance (ENG-175)', () => {
  // Sanity anchor: proves the trim is load-bearing rather than decorative. If Date.parse ever
  // started tolerating trailing whitespace, this test would go green for the wrong reason and the
  // cases below would stop proving anything.
  it('Date.parse itself rejects a trailing newline — the trim is why the gate survives one', () => {
    expect(Number.isFinite(Date.parse('2026-07-24T13:45:00.000Z\n'))).toBe(false)
    expect(Number.isFinite(Date.parse('2026-07-24T13:45:00.000Z'))).toBe(true)
  })

  it.each([
    ['trailing newline', '2026-07-24T13:45:00.000Z\n'],
    ['leading + trailing spaces', '  2026-07-24T13:45:00.000Z  '],
  ])('parses a boundary with %s and still grandfathers a pre-boundary NULL row', async (_label, raw) => {
    vi.resetModules()
    vi.stubEnv('CONTENT_CLASS_MIGRATION_TS', raw)
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const mod = await import('./publish-sources')
      // No misconfiguration log — the value is valid once trimmed.
      expect(errSpy).not.toHaveBeenCalled()
      expect(mod.CONTENT_CLASS_MIGRATION_TS).toBe('2026-07-24T13:45:00.000Z')
      // A NULL-class row created BEFORE the boundary is grandfathered, not refused.
      const out = {
        content_class: null,
        research_derived: false,
        sources: SOURCES,
        created_at: '2026-07-24T13:07:21.885Z',
      }
      expect(mod.sourcesGateReason(out)).toBeFalsy()
    } finally {
      errSpy.mockRestore()
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })

  it('treats an EMPTY env as unset (documented fallback) rather than parsing "" to NaN and blocking everything', async () => {
    vi.resetModules()
    vi.stubEnv('CONTENT_CLASS_MIGRATION_TS', '   ')
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const mod = await import('./publish-sources')
      expect(errSpy).not.toHaveBeenCalled()
      expect(mod.CONTENT_CLASS_MIGRATION_TS).toBe('2026-07-24T13:45:00.000Z')
      // Still fail-CLOSED in the direction that matters: a POST-migration NULL is refused.
      expect(
        mod.sourcesGateReason({
          content_class: null,
          research_derived: false,
          sources: SOURCES,
          created_at: '2026-07-25T00:00:00Z',
        }),
      ).toBeTruthy()
    } finally {
      errSpy.mockRestore()
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })

  /**
   * The default is the OTHER half of ENG-175. The `||` branch above exists precisely for a cleared
   * dashboard field or a botched `vercel env add` — so whatever the default is, it is what the gate
   * runs on the day someone clears the env. It used to be the migration-APPLY instant
   * (2026-07-24T10:32:31Z), 3h13m before the classifier deployed, which silently re-created the
   * exact outage this ticket is about: enumerated on prod, `content_class IS NULL AND created_at >=
   * 10:32:31Z` returns 4 legitimately-NULL gap rows, including `cfa295c6` (13:07:21.885Z) — the row
   * ENG-175 exists to unblock. It is now prod's measured deploy-ready instant, matching the env
   * actually set on Vercel Production.
   *
   * Both directions are asserted, because "grandfather more" is only safe if the fail-closed arm
   * still holds: a client-minted NULL cannot reach the widened window, since the DDL trigger forces
   * `created_at := now()` on every non-service INSERT.
   */
  it('with NO env at all, grandfathers the ENG-175 gap row and still refuses a post-deploy NULL', async () => {
    vi.resetModules()
    vi.stubEnv('CONTENT_CLASS_MIGRATION_TS', undefined as unknown as string)
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const mod = await import('./publish-sources')
      expect(errSpy).not.toHaveBeenCalled()

      // The real blocked row: NULL class, created inside the migration→deploy gap.
      expect(
        mod.sourcesGateReason({
          content_class: null,
          research_derived: true,
          sources: SOURCES,
          created_at: '2026-07-24T13:07:21.885Z',
        }),
      ).toBeNull()

      // ...and the fail-closed arm is untouched: anything created after the boundary is refused,
      // which is every row a client can mint today (trigger-forced `created_at := now()`).
      expect(
        mod.sourcesGateReason({
          content_class: null,
          research_derived: true,
          sources: SOURCES,
          created_at: '2026-07-24T13:45:00.001Z',
        }),
      ).toBeTruthy()
    } finally {
      errSpy.mockRestore()
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })
})

// ─── ENG-1383 — a highlight reel of the operator's own pasted video ───
//
// Andre, 18 Oct: such a reel may post with that video as its only source, the caption saying so
// plainly. The class is server-managed (trigger-guarded) and written only by the styled-video maker;
// everything else with no verified source stays blocked.
describe('ENG-1383 — pasted_video', () => {
  const X_POST = [{ url: 'https://x.com/cb_doge/status/2110915288296575280', title: 'Here’s the full Tesla Roadster unveiling event.', source_name: '@cb_doge' }]
  const REEL = { video_url: 'https://cdn.example/reel.mp4', video_status: 'completed' }
  const CAPTION = 'Tesla Roadster event shows hovering vehicle\n\nSources: @cb_doge.\n\nVideo: @cb_doge on X.'
  const FLAG = "From @cb_doge's own footage."

  it('publishes with the video as its source and the flag line in the caption', () => {
    const r = applyCaptionSources({ ...REEL, content_class: 'pasted_video', research_derived: true, sources: X_POST }, CAPTION, 'instagram')
    expect(r.blocked).toBe(false)
    expect(r.caption).toContain(`\n\n${FLAG}`)
    // ENG-1441 — the caption's own "Sources: @cb_doge." names the one source: no second line.
    expect(r.caption).toBe(`${CAPTION}\n\n${FLAG}`)
    expect(r.sourceBlock).toBe('\n\nSources: x.com')
    expect(sourcesGateReason({ content_class: 'pasted_video', research_derived: true, sources: X_POST })).toBeNull()
  })

  it('the flag line is added once — never twice when the caption already carries it', () => {
    const r = applyCaptionSources({ ...REEL, content_class: 'pasted_video', sources: X_POST }, `${CAPTION}\n\n${FLAG}`, 'instagram')
    expect(r.caption.split(FLAG)).toHaveLength(2)
  })

  it('an operator caption without the flag still ships with it, also when sources are opted out', () => {
    const out: SourcedOutput = { ...REEL, content_class: 'pasted_video', sources: X_POST }
    expect(applyCaptionSources(out, 'Flying cars are real.', 'instagram').caption).toContain(FLAG)
    const optedOut = applyCaptionSources(out, 'Flying cars are real.', 'instagram', { includeSources: false })
    expect(optedOut).toEqual({ caption: `Flying cars are real.\n\n${FLAG}`, blocked: false, omittedSources: true })
  })

  it('a bare handle or a link with no name still names the creator', () => {
    const bare = applyCaptionSources({ ...REEL, content_class: 'pasted_video', sources: [{ url: 'https://www.tiktok.com/@nasa/video/1', source_name: 'nasa' }] }, 'x', 'instagram')
    expect(bare.caption).toContain("From @nasa's own footage.")
    const unnamed = applyCaptionSources({ ...REEL, content_class: 'pasted_video', sources: [{ url: 'https://x.com/SpaceX/status/9' }] }, 'x', 'instagram')
    expect(unnamed.caption).toContain("From @SpaceX's own footage.")
    const channel = applyCaptionSources({ ...REEL, content_class: 'pasted_video', sources: [{ url: 'https://www.youtube.com/watch?v=abc', source_name: 'Y Combinator' }] }, 'x', 'instagram')
    expect(channel.caption).toContain("From Y Combinator's own footage.")
  })

  it('with no source at all it is refused like any piece that needs sources', () => {
    expect(applyCaptionSources({ ...REEL, content_class: 'pasted_video', sources: [] }, CAPTION, 'instagram').blocked).toBe(true)
    // Opting out of sources never posts it unflagged.
    expect(applyCaptionSources({ ...REEL, content_class: 'pasted_video', sources: [] }, CAPTION, 'instagram', { includeSources: false }).blocked).toBe(true)
    expect(sourcesGateReason({ content_class: 'pasted_video', sources: [] })).toBeTruthy()
  })

  it('the same reel classed factual_unverified (a news reel, a searched clip) stays blocked, flag or not', () => {
    const r = applyCaptionSources({ ...REEL, content_class: 'factual_unverified', research_derived: true, sources: X_POST }, `${CAPTION}\n\n${FLAG}`, 'instagram')
    expect(r.blocked).toBe(true)
    expect(r.reason).toMatch(/no source could be verified/)
    expect(sourcesGateReason({ content_class: 'factual_unverified', research_derived: true, sources: X_POST })).toMatch(/no source could be verified/)
  })

  it('a reel whose research found verified sources ships them as before, with no flag', () => {
    const sources = [...X_POST, { url: 'https://reuters.com/tesla-roadster', source_name: 'Reuters' }]
    const r = applyCaptionSources({ ...REEL, content_class: 'factual', research_derived: true, sources }, 'Roadster unveiled.', 'instagram')
    expect(r).toMatchObject({ blocked: false, caption: 'Roadster unveiled.\n\nSources: x.com | reuters.com' })
  })
})

// ─── ENG-1441 — one Sources line, never two ───
//
// The styled-video maker writes the sources by name ("Sources: @cb_doge.", "Sources: Reuters, CNN.");
// the publish step used to add the publisher line under it as well. A caption's own line now counts
// only when it names EVERY verified source, so a fabricated or partial line still gets the real one.
describe('ENG-1441 — a caption that already names its sources gets no second Sources line', () => {
  const sourceLines = (caption: string) => caption.split('\n').filter((line) => /^sources?\s*:/i.test(line.trim()))

  it('the prod pasted-video reel (ef94dc0b): one Sources line, flag and credits kept, gate unchanged', () => {
    const out: SourcedOutput = {
      content_class: 'pasted_video',
      research_derived: true,
      video_url: 'https://cdn.example/reel.mp4',
      sources: [{ url: 'https://x.com/cb_doge/status/2110915288296575280', title: 'Here’s the full Tesla Roadster unveiling event.', source_name: '@cb_doge' }],
    }
    const caption = "Tesla Roadster demo shows vertical ramp landing\n\nA demonstration shows a Tesla car driving up a vertical ramp.\n\nSources: @cb_doge.\n\nVideo: @cb_doge on X.\n\nPhotos: theverge.com.\n\nFrom @cb_doge's own footage."
    const r = applyCaptionSources(out, caption, 'instagram')
    expect(r).toMatchObject({ blocked: false, caption, sourceBlock: '\n\nSources: x.com' })
    expect(sourceLines(r.caption)).toEqual(['Sources: @cb_doge.'])
    expect(sourcesGateReason(out)).toBeNull()
  })

  it('a normal news carousel whose caption names its sources by outlet keeps one line', () => {
    const out: SourcedOutput = { content_class: 'factual', carousel_copy: { slides: [] }, sources: SOURCES }
    const caption = 'Markets fell on Friday.\n\nSources: Reuters, Bloomberg.'
    expect(applyCaptionSources(out, caption, 'instagram')).toMatchObject({ blocked: false, caption })
    // By host, any case, with Markdown emphasis — still the caption's own line.
    const hosts = 'Markets fell.\n\n**SOURCES:** reuters.com, bloomberg.com'
    expect(applyCaptionSources(out, hosts, 'linkedin').caption).toBe(hosts)
  })

  it('a caption with no Sources line still gets one — a Video credit or the flag is not a Sources line', () => {
    const news: SourcedOutput = { content_class: 'factual', video_url: 'https://cdn/v.mp4', sources: [{ url: 'https://www.tiktok.com/@nasa/video/1', source_name: 'nasa' }] }
    const r = applyCaptionSources(news, 'Launch day.\n\nVideo: @nasa on TikTok.', 'instagram')
    expect(r.caption).toBe('Launch day.\n\nVideo: @nasa on TikTok.\n\nSources: tiktok.com')
    expect(applyCaptionSources({ content_class: 'factual', sources: SOURCES }, 'Plain body', 'linkedin').caption)
      .toBe('Plain body\n\nSources: reuters.com | bloomberg.com')
  })

  it('a Sources line that misses a verified source still gets the verified line appended', () => {
    const out: SourcedOutput = { content_class: 'factual', carousel_copy: { slides: [] }, sources: SOURCES }
    const r = applyCaptionSources(out, 'Markets fell.\n\nSources: Reuters.', 'instagram')
    expect(r.caption).toBe('Markets fell.\n\nSources: Reuters.\n\nSources: reuters.com | bloomberg.com')
    // A name inside a longer word does not count ("Reutersville" is not Reuters).
    const lookalike = applyCaptionSources(out, 'x\n\nSources: Reutersville, Bloombergish', 'instagram')
    expect(lookalike.caption.endsWith('Sources: reuters.com | bloomberg.com')).toBe(true)
  })

  it.each([
    ['a look-alike host', 'Sources: fake-reuters.com, bloomberg.com'],
    ['a host under another domain', 'Sources: reuters.com.evil.net, bloomberg.com'],
    ['a link that only mentions the host in its path', 'Sources: https://evil.com/reuters.com, bloomberg.com'],
    ['a name inside a phrase', 'Sources: not Reuters, Bloomberg'],
    ['the verified set padded with one more', 'Sources: Reuters, Bloomberg, a leaked WHO memo'],
    ['two lines, one of them made up', 'Sources: Reuters, Bloomberg.\n\nSources: a leaked WHO memo'],
  ])('%s does not stand in for the verified line', (_label, line) => {
    const out: SourcedOutput = { content_class: 'factual', carousel_copy: { slides: [] }, sources: SOURCES }
    const r = applyCaptionSources(out, `Markets fell.\n\n${line}`, 'instagram')
    expect(r.caption.endsWith('\n\nSources: reuters.com | bloomberg.com')).toBe(true)
  })

  it('a prose line in a LinkedIn body that starts with "Sources:" is not a source list', () => {
    const out: SourcedOutput = { content_class: 'factual', sources: SOURCES }
    const body = 'Sources: Reuters and Bloomberg both reported the cut.\n\nMore context here.'
    expect(applyCaptionSources(out, body, 'linkedin').caption).toBe(`${body}\n\nSources: reuters.com | bloomberg.com`)
  })

  it('a source named "Sources" never matches the label itself: an empty list names nothing', () => {
    const out: SourcedOutput = { content_class: 'factual', carousel_copy: { slides: [] }, sources: [{ url: 'https://example.com/a', source_name: 'Sources' }] }
    expect(applyCaptionSources(out, 'Body.\n\nSources:', 'instagram').caption).toBe('Body.\n\nSources:\n\nSources: example.com')
    expect(applyCaptionSources(out, 'Body.\n\n**Sources:**', 'instagram').caption).toBe('Body.\n\n**Sources:**\n\nSources: example.com')
  })

  it('a line listing stored sources past the cited cap still counts (staging 1ac86043), a name not stored does not', () => {
    const stored = Array.from({ length: 30 }, (_, i) => ({ url: `https://outlet${i}.com/a`, source_name: `outlet${i}.com` }))
    const out: SourcedOutput = { content_class: 'factual', carousel_copy: { slides: [] }, sources: stored }
    const all = `Body.\n\nSources: ${stored.map((s) => s.source_name).join(', ')}.`
    expect(applyCaptionSources(out, all, 'instagram').caption).toBe(all)
    const padded = `${all.slice(0, -1)}, outlet99.com.`
    expect(sourceLines(applyCaptionSources(out, padded, 'instagram').caption)).toHaveLength(2)
  })

  it('a name holding "&" or "and" counts whole; full-width commas split names', () => {
    const out: SourcedOutput = {
      content_class: 'factual',
      carousel_copy: { slides: [] },
      sources: [{ url: 'https://att.com/a', source_name: 'AT&T' }, { url: 'https://pg.com/b', source_name: 'Procter and Gamble' }],
    }
    for (const line of ['Sources: AT&T, Procter and Gamble.', 'Sources: AT&T，Procter and Gamble']) {
      expect(applyCaptionSources(out, `Body.\n\n${line}`, 'instagram').caption).toBe(`Body.\n\n${line}`)
    }
  })

  it('a link to any page on a verified host names that host (the verified line shows only the host)', () => {
    const out: SourcedOutput = { content_class: 'factual', carousel_copy: { slides: [] }, sources: SOURCES }
    const line = 'Sources: https://reuters.com/another-story, https://bloomberg.com'
    expect(applyCaptionSources(out, `Body.\n\n${line}`, 'instagram').caption).toBe(`Body.\n\n${line}`)
  })

  it('a link to the source, the handle with "@" or "www.", and "and" between names all count', () => {
    const out: SourcedOutput = { content_class: 'factual', carousel_copy: { slides: [] }, sources: SOURCES }
    for (const line of ['Sources: https://www.reuters.com/x and Bloomberg', 'Source: www.reuters.com; @bloomberg', 'Sources: “Reuters” & (Bloomberg).']) {
      expect(applyCaptionSources(out, `Body.\n\n${line}`, 'instagram').caption).toBe(`Body.\n\n${line}`)
    }
  })
})
