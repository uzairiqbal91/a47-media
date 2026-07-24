import { describe, it, expect } from 'vitest'
import { applyCaptionSources, sourcesGateReason, type SourcedOutput } from './publish-sources'

const SOURCES = [
  { url: 'https://reuters.com/a', source_name: 'Reuters' },
  { url: 'https://bloomberg.com/b', source_name: 'Bloomberg' },
]

describe('applyCaptionSources', () => {
  it('no-ops for non-research content', () => {
    const out: SourcedOutput = { research_derived: false, sources: SOURCES }
    const r = applyCaptionSources(out, 'my caption', 'x')
    expect(r).toEqual({ caption: 'my caption', blocked: false })
  })

  it('appends a full footnote for a text output', () => {
    const out: SourcedOutput = { research_derived: true, sources: SOURCES } // no media fields → text
    const r = applyCaptionSources(out, 'body', 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption).toContain('body')
    expect(r.caption).toContain('---\nSources:')
    expect(r.caption).toContain('1. Reuters — https://reuters.com/a')
  })

  it('appends a compact caption block for a non-text (carousel) output', () => {
    const out: SourcedOutput = { research_derived: true, sources: SOURCES, carousel_copy: { caption: 'x' } }
    const r = applyCaptionSources(out, 'promo caption', 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption.startsWith('promo caption')).toBe(true)
    expect(r.caption).toContain('Sources:')
  })

  it('uses domains-only fallback for a video output on a tight platform (X)', () => {
    const out: SourcedOutput = { research_derived: true, sources: SOURCES, video_url: 'https://cdn/v.mp4' }
    // Base caption already near the 280 budget → only domains fit.
    const base = 'a'.repeat(230)
    const r = applyCaptionSources(out, base, 'x')
    expect(r.blocked).toBe(false)
    expect(r.caption).toContain('Sources: reuters.com')
    expect(r.caption).not.toContain('https://reuters.com/a')
  })

  it('blocks a research-derived non-text piece when no sources fit', () => {
    const out: SourcedOutput = { research_derived: true, sources: SOURCES, audio_file: { file_url: 'u' } }
    const base = 'a'.repeat(279) // leaves 1 char on X — nothing fits
    const r = applyCaptionSources(out, base, 'x')
    expect(r.blocked).toBe(true)
    expect(r.reason).toBeTruthy()
  })

  it('blocks a research-derived piece with no sources persisted', () => {
    const out: SourcedOutput = { research_derived: true, sources: [] }
    const r = applyCaptionSources(out, 'body', 'linkedin')
    expect(r.blocked).toBe(true)
  })

  it('does not double-append when the body already carries OUR structural footnote', () => {
    const out: SourcedOutput = { research_derived: true, sources: SOURCES }
    // A real, already-rendered footnote (the `---\nSources:` structural marker that
    // formatSourceFootnote / appendFootnoteToTextContent emit) is not re-appended — idempotent.
    const withFootnote = 'body\n\n---\nSources:\n1. Reuters — https://reuters.com/a\n2. Bloomberg — https://bloomberg.com/b'
    const r = applyCaptionSources(out, withFootnote, 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption).toBe(withFootnote)
  })

  it('does NOT let a fabricated bare "Sources:" line suppress the real verified footnote (bypass closed)', () => {
    // Previously a bare-substring `hasSourcesBlock` check let ANY caption containing "Sources:"
    // short-circuit the append — silently dropping the real verified citations. The dedupe is now
    // structural (`---\nSources:`), so a fabricated bare line no longer suppresses the real footnote.
    const out: SourcedOutput = { research_derived: true, sources: SOURCES }
    const r = applyCaptionSources(out, 'body\n\nSources: reuters.com', 'linkedin')
    expect(r.blocked).toBe(false)
    expect(r.caption.startsWith('body\n\nSources: reuters.com')).toBe(true)
    expect(r.caption).toContain('---\nSources:')
    expect(r.caption).toContain('https://reuters.com/a')
    expect(r.caption).toContain('https://bloomberg.com/b')
  })
})

describe('sourcesGateReason', () => {
  it('is null for non-research content', () => {
    expect(sourcesGateReason({ research_derived: false })).toBeNull()
    expect(sourcesGateReason({ research_derived: false, sources: [] })).toBeNull()
  })
  it('is null when a research piece has sources', () => {
    expect(sourcesGateReason({ research_derived: true, sources: SOURCES })).toBeNull()
  })
  it('returns a reason when a research piece has no sources', () => {
    expect(sourcesGateReason({ research_derived: true, sources: [] })).toBeTruthy()
    expect(sourcesGateReason({ research_derived: true })).toBeTruthy()
  })
})
