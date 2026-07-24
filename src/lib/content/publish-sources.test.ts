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

// ─── applyCaptionSources — caption emission per class ───
describe('applyCaptionSources', () => {
  it('creative → publishes with NOTHING appended (AE5)', () => {
    const out: SourcedOutput = { content_class: 'creative', sources: SOURCES }
    const r = applyCaptionSources(out, 'my caption', 'x')
    expect(r).toEqual({ caption: 'my caption', blocked: false })
  })

  it('factual text output → appends a full footnote', () => {
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: SOURCES }
    const r = applyCaptionSources(out, 'body', 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption).toContain('body')
    expect(r.caption).toContain('---\nSources:')
    expect(r.caption).toContain('1. Reuters — https://reuters.com/a')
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
    expect(r.caption).toContain('https://reuters.com/a')
    expect(r.caption).not.toContain('bloomberg.com') // a source NOT on the row never appears
    expect(r.caption).not.toContain(rejected)
  })

  it('factual video on a tight platform (X) → domains-only fallback', () => {
    const out: SourcedOutput = { content_class: 'factual', sources: SOURCES, video_url: 'https://cdn/v.mp4' }
    const base = 'a'.repeat(230)
    const r = applyCaptionSources(out, base, 'x')
    expect(r.blocked).toBe(false)
    expect(r.caption).toContain('Sources: reuters.com')
    expect(r.caption).not.toContain('https://reuters.com/a')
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

  it('factual → does not double-append when the body already carries OUR structural footnote', () => {
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: SOURCES }
    const withFootnote = 'body\n\n---\nSources:\n1. Reuters — https://reuters.com/a\n2. Bloomberg — https://bloomberg.com/b'
    const r = applyCaptionSources(out, withFootnote, 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption).toBe(withFootnote)
  })

  it('factual → a fabricated bare "Sources:" line does NOT suppress the real verified footnote', () => {
    const out: SourcedOutput = { content_class: 'factual', research_derived: true, sources: SOURCES }
    const r = applyCaptionSources(out, 'body\n\nSources: reuters.com', 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption.startsWith('body\n\nSources: reuters.com')).toBe(true)
    expect(r.caption).toContain('---\nSources:')
    expect(r.caption).toContain('https://reuters.com/a')
    expect(r.caption).toContain('https://bloomberg.com/b')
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
      expect(r.caption).toContain('---\nSources:')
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
