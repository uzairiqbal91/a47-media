/**
 * U2 — the shared lens assembly (R9, R10, R24, AE2, AE7).
 *
 * The load-bearing test here is `the reconstruction path is byte-identical`. Everything else this
 * unit does is additive — a lens that had a document starts sending it — but the reconstruction
 * path covers every lens that does NOT have one, and a change there would alter their output while
 * reading exactly like a pure refactor. So it is pinned against a FROZEN replica of the expression
 * the five call sites held before U2, not against the current implementation.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import {
  assembleLens,
  assembleLensText,
  readLensDocument,
  looksLikeLensData,
  hasSubstantiveLensData,
  LensBudgetExceededError,
  LENS_DOCUMENT_MAX_CHARS,
  LENS_DOCUMENT_HEADROOM,
  LONGEST_LIVE_LENS_DOCUMENT_CHARS,
} from '@/lib/lens/lens-assembly'

/**
 * The pre-U2 builder, frozen. Copied verbatim from `src/lib/lens/lens-parser.ts` as of
 * e520629e, plus the `payload ? … : sentinel` expression the five call sites wrapped it in.
 *
 * DO NOT re-import the live `lensDataToMarkdown` here. The whole value of this replica is that it
 * cannot follow a change to the real one — a test that imported the implementation would assert
 * the implementation equals itself and pass through any rewrite.
 */
function frozenPreU2Builder(
  payload: Record<string, unknown> | null,
  sentinel: string,
): string {
  if (!payload) return sentinel
  const data = payload as Record<string, string | undefined>
  const sections = [
    { header: '# Brand Voice & Personality', content: data.brand_voice },
    { header: '# Target Audience', content: data.target_audience },
    { header: '# Topics Covered', content: data.topics_covered },
    { header: '# Tone & Style', content: data.tone_style },
    { header: '# Editorial Perspective', content: data.editorial_perspective },
    { header: '# Content Goals', content: data.content_goals },
  ]
  return sections
    .map(({ header, content }) => {
      if (!content || content.trim().length === 0) {
        return `${header}\n\n(Not yet defined)`
      }
      return `${header}\n\n${content.trim()}`
    })
    .join('\n\n')
}

/** Every .ts/.tsx file under `dir`, recursively. Test files are included deliberately: a test that
 *  reconstructs the lens itself is asserting against a copy, not against the shipped path. */
function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name)
    if (e.isDirectory()) return walk(full)
    return /\.tsx?$/.test(e.name) ? [full] : []
  })
}

const SIX_FIELDS = {
  brand_voice: 'Confident, plain.',
  target_audience: 'Mid-market operators.',
  topics_covered: 'Business, tech.',
  tone_style: 'Short paragraphs.',
  editorial_perspective: 'Follow the money.',
  content_goals: 'Educate.',
}

const FULL_DOCUMENT = `# Acme — Brand Voice & Editorial Profile

## Brand Voice & Personality

Acme writes confidently.

## Voice Fidelity Sample

> Consider a scenario in which the regulator blinks first.

## Metadata

| Field | Value |
|---|---|
| Generated at | 2026-08-05T00:00:00Z |
`

describe('R9 — the whole approved document reaches the model', () => {
  it('yields the full document for a master lens that has one', () => {
    const assembled = assembleLens({
      lens_type: 'master',
      json_payload: { ...SIX_FIELDS, master_lens_md: FULL_DOCUMENT },
    })

    expect(assembled.source).toBe('document')
    // Byte-identical up to the fidelity sample's section, which U6a rewrites in place — see
    // `fidelity-sample.test.ts`. Everything before and after it is the stored document untouched.
    expect(assembled.text.startsWith(FULL_DOCUMENT.slice(0, FULL_DOCUMENT.indexOf('## Voice')))).toBe(true)
    expect(assembled.text).toContain('| Generated at | 2026-08-05T00:00:00Z |')
    expect(assembled.fidelitySampleContained).toBe(true)
  })

  it('is byte-identical to the stored document when it has no fidelity sample', () => {
    // The containment is the ONLY thing standing between the stored document and the prompt. A
    // document without that section must come back exactly as stored — no reflow, no trim, no
    // whitespace collapse (KTD12).
    const doc = FULL_DOCUMENT.replace(
      /## Voice Fidelity Sample\n\n> Consider a scenario in which the regulator blinks first\.\n\n/,
      '',
    )
    const assembled = assembleLens({ lens_type: 'master', json_payload: { master_lens_md: doc } })

    expect(assembled.text).toBe(doc)
    expect(assembled.fidelitySampleContained).toBe(false)
  })

  it('reads the document key off the version’s own type, not a hardcoded master', () => {
    for (const lensType of ['master', 'sample', 'qa'] as const) {
      const assembled = assembleLens({
        lens_type: lensType,
        json_payload: { [`${lensType}_lens_md`]: `# ${lensType} doc` },
      })
      expect(assembled, lensType).toEqual({
        text: `# ${lensType} doc`,
        source: 'document',
        fidelitySampleContained: false,
      })
    }
  })

  it('carries the sections the six-field reconstruction drops', () => {
    // The measured deficit, in miniature: the Voice Fidelity Sample and the Metadata table are in
    // the document and in no structured field, so the pre-U2 path could not deliver them however
    // complete the payload was.
    const payload = { ...SIX_FIELDS, master_lens_md: FULL_DOCUMENT }
    const now = assembleLens({ lens_type: 'master', json_payload: payload }).text
    const before = frozenPreU2Builder(payload, '(No creator lens defined)')

    expect(now).toContain('Voice Fidelity Sample')
    expect(now).toContain('| Generated at |')
    expect(before).not.toContain('Voice Fidelity Sample')
    expect(before).not.toContain('| Generated at |')
  })
})

describe('R10 — the fallback is keyed on ABSENCE, never on length or quality (AE2)', () => {
  it('falls back to the reconstruction when the document key is missing', () => {
    const assembled = assembleLens({ lens_type: 'master', json_payload: { ...SIX_FIELDS } })
    expect(assembled.source).toBe('reconstruction')
    expect(assembled.text).toContain('# Brand Voice & Personality')
  })

  it('falls back when the value is not a string', () => {
    for (const doc of [null, 42, {}, []] as unknown[]) {
      const assembled = assembleLens({
        lens_type: 'master',
        json_payload: { ...SIX_FIELDS, master_lens_md: doc },
      })
      expect(assembled.source, String(doc)).toBe('reconstruction')
    }
  })

  it('falls back on whitespace-only, which is absence and not a short document', () => {
    const assembled = assembleLens({
      lens_type: 'master',
      json_payload: { ...SIX_FIELDS, master_lens_md: '   \n\t  ' },
    })
    expect(assembled.source).toBe('reconstruction')
  })

  it('sends a ONE-CHARACTER document rather than the reconstruction', () => {
    // The threshold test. Anything that made this return the reconstruction would be a thinness
    // rule, and a thinness rule silently swaps a client's real lens for a rebuild of six of its
    // fields — invisibly, because the reconstruction always renders something. ENG-170 deleted
    // exactly this shape on the source corpus rather than tuning it.
    const assembled = assembleLens({
      lens_type: 'master',
      json_payload: { ...SIX_FIELDS, master_lens_md: 'x' },
    })
    expect(assembled).toEqual({ text: 'x', source: 'document', fidelitySampleContained: false })
  })

  it('prefers a document even when the six fields are richer than it', () => {
    const assembled = assembleLens({
      lens_type: 'master',
      json_payload: { ...SIX_FIELDS, master_lens_md: '# Short' },
    })
    expect(assembled.text).toBe('# Short')
    expect(assembled.text.length).toBeLessThan(
      frozenPreU2Builder({ ...SIX_FIELDS }, '').length,
    )
  })
})

describe('R24 — the reconstruction path is byte-identical to the pre-U2 builder', () => {
  const cases: Array<[string, Record<string, unknown> | null]> = [
    ['all six fields', { ...SIX_FIELDS }],
    ['no fields at all', {}],
    ['three of six', { brand_voice: 'A', topics_covered: 'B', content_goals: 'C' }],
    ['a field that is whitespace only', { ...SIX_FIELDS, tone_style: '   ' }],
    ['a field that needs trimming', { ...SIX_FIELDS, brand_voice: '\n  Confident.  \n' }],
    ['unrelated keys alongside', { ...SIX_FIELDS, card_summary: 'x', client_metadata: {} }],
    ['no payload', null],
  ]

  for (const [name, payload] of cases) {
    it(`matches for ${name}`, () => {
      const sentinel = '(No creator lens defined)'
      const now = assembleLensText({ lens_type: 'master', json_payload: payload }, sentinel)
      expect(now).toBe(frozenPreU2Builder(payload, sentinel))
    })
  }

  it('preserves the pre-U2 THROW on a non-string field, rather than papering over it', () => {
    // `lensDataToMarkdown` calls `.trim()` on whatever the six keys hold, so a numeric or object
    // value has always crashed the reconstruction. Byte-identical means identical here too:
    // swallowing it would be a behaviour change dressed as a refactor, and the six keys are
    // written only by `parseMasterMarkdown`/`parseMarkdownToLensData`, which emit strings.
    const payload = { ...SIX_FIELDS, target_audience: 42 }
    expect(() => frozenPreU2Builder(payload, '')).toThrow(TypeError)
    expect(() =>
      assembleLensText({ lens_type: 'master', json_payload: payload }, ''),
    ).toThrow(TypeError)
  })

  it('keeps each call site’s own no-payload sentinel', () => {
    // pipeline.ts and orchestrator.ts said '(No creator lens defined)'; brand-identity.ts said
    // null. Reconciling them is not this unit's job, and quietly picking one would change the
    // agent's brand document for every lens-less workspace.
    const version = { lens_type: 'master', json_payload: null }
    expect(assembleLensText(version, '(No creator lens defined)')).toBe('(No creator lens defined)')
    expect(assembleLensText(version, null)).toBeNull()
    expect(assembleLensText(null, null)).toBeNull()
    expect(assembleLensText(undefined, '(No creator lens defined)')).toBe('(No creator lens defined)')
  })
})

describe('AE7 — the budget is derived, and fails loudly rather than truncating', () => {
  it('is derived from the measurement and the headroom, not written down', () => {
    // Asserts the RELATIONSHIP, not the value. A test pinning 29088 would go green forever while
    // a re-measurement left the cap behind — which is the failure mode KTD3 names.
    expect(LENS_DOCUMENT_MAX_CHARS).toBe(
      Math.ceil(LONGEST_LIVE_LENS_DOCUMENT_CHARS * LENS_DOCUMENT_HEADROOM),
    )
  })

  it('leaves room for the longest live document with its final section intact', () => {
    // AE7's first half: the longest document measured in production survives assembly whole.
    const tail = '\n\n## Metadata\n\n| Field | Value |\n'
    const longest =
      'x'.repeat(LONGEST_LIVE_LENS_DOCUMENT_CHARS - tail.length) + tail
    expect(longest).toHaveLength(LONGEST_LIVE_LENS_DOCUMENT_CHARS)

    const assembled = assembleLens({
      lens_type: 'master',
      json_payload: { master_lens_md: longest },
    })

    expect(assembled.source).toBe('document')
    expect(assembled.text).toHaveLength(LONGEST_LIVE_LENS_DOCUMENT_CHARS)
    expect(assembled.text.endsWith(tail)).toBe(true)
  })

  it('throws above the cap instead of slicing', () => {
    const oversized = 'x'.repeat(LENS_DOCUMENT_MAX_CHARS + 1)
    expect(() =>
      assembleLens({ lens_type: 'master', json_payload: { master_lens_md: oversized } }),
    ).toThrow(LensBudgetExceededError)
  })

  it('accepts a document of exactly the cap', () => {
    const exact = 'x'.repeat(LENS_DOCUMENT_MAX_CHARS)
    expect(assembleLens({ lens_type: 'master', json_payload: { master_lens_md: exact } }).text)
      .toHaveLength(LENS_DOCUMENT_MAX_CHARS)
  })

  it('names the fix in the error, so the next person does not truncate the lens', () => {
    let message = ''
    try {
      assembleLens({
        lens_type: 'master',
        json_payload: { master_lens_md: 'x'.repeat(LENS_DOCUMENT_MAX_CHARS + 1) },
      })
    } catch (e) {
      message = (e as Error).message
    }
    expect(message).toContain('LENS_DOCUMENT_HEADROOM')
    expect(message).toContain('do not truncate the lens')
  })
})

describe('a read that forgets lens_type is a programming error, not a quiet fallback', () => {
  it('throws when the row omits the column entirely', () => {
    // The trap this unit is most likely to fall into: widen four SELECTs, miss the fifth, and the
    // fifth silently keeps sending the reconstruction while looking converged.
    expect(() =>
      assembleLens({ json_payload: { master_lens_md: FULL_DOCUMENT } } as never),
    ).toThrow(/without `lens_type`/)
  })

  it('falls back quietly when lens_type is genuinely null', () => {
    // Distinct from the case above: a null column means there is no `<type>_lens_md` key to read,
    // which is a data shape rather than a missed SELECT. (`lens_versions.lens_type` is NOT NULL
    // DEFAULT 'qa', so this should not occur — it is handled rather than trusted.)
    const assembled = assembleLens({
      lens_type: null,
      json_payload: { ...SIX_FIELDS, master_lens_md: FULL_DOCUMENT },
    })
    expect(assembled.source).toBe('reconstruction')
  })
})

describe('R24 — the reconstruction is reachable only through the assembly', () => {
  it('leaves no module outside the assembly IMPORTING lensDataToMarkdown', () => {
    // Not a grep for the helper's NAME — that guard shape is recorded in this repo as vacuous,
    // because a site can import the assembly and still hold its own copy of the transformation.
    // This asserts the direction that can actually regress: nothing outside the assembly reaches
    // the six-field builder at all. A sixth call site added later has to come through
    // `assembleLens`, or this goes red.
    //
    // Keyed on the IMPORT, not on a call-shaped regex. Four files discuss `lensDataToMarkdown(…)`
    // in prose — including the very comments explaining why the old slice was wrong — and a text
    // match cannot tell a doc comment from a call. An import can: the symbol is not reachable
    // without one, so this is exact in both directions rather than merely noisy in one.
    const roots = ['src/lib', 'src/app', 'src/components']
    const allowed = new Set([
      // The assembly itself — the one legitimate caller.
      'src/lib/lens/lens-assembly.ts',
      // The print/export path, explicitly out of scope per the plan's Scope Boundaries: it serves
      // humans downloading a PDF, not models, and already implements its own prefer-then-fallback.
      'src/lib/clients/fetch-lens-for-print.ts',
    ])
    const IMPORTS_BUILDER = /import\s*\{[^}]*\blensDataToMarkdown\b[^}]*\}\s*from/

    const offenders = roots
      .flatMap((root) => walk(join(process.cwd(), root)))
      .filter((f) => !allowed.has(relative(process.cwd(), f)))
      .filter((f) => IMPORTS_BUILDER.test(readFileSync(f, 'utf8')))
      .map((f) => relative(process.cwd(), f))

    expect(offenders).toEqual([])
  })

  it('the import scan is non-vacuous — it detects a real import', () => {
    // Proves the regex matches the form the converged sites used to carry, so an empty offender
    // list above means "nobody imports it" rather than "the pattern never matches anything".
    const IMPORTS_BUILDER = /import\s*\{[^}]*\blensDataToMarkdown\b[^}]*\}\s*from/
    expect(
      IMPORTS_BUILDER.test(readFileSync(join(process.cwd(), 'src/lib/clients/fetch-lens-for-print.ts'), 'utf8')),
    ).toBe(true)
    expect(IMPORTS_BUILDER.test("import { assembleLensText } from '@/lib/lens/lens-assembly'")).toBe(false)
  })
})

describe('readLensDocument / looksLikeLensData', () => {
  it('returns the raw document without normalising it', () => {
    const doc = '  # Leading space kept\n\n\n\nand internal blank lines kept  '
    expect(
      readLensDocument({ lens_type: 'qa', json_payload: { qa_lens_md: doc } }),
    ).toBe(doc)
  })

  it('duck-types a LensData payload', () => {
    expect(looksLikeLensData({ ...SIX_FIELDS })).toBe(true)
    expect(looksLikeLensData({ brand_voice: 'only one' })).toBe(true)
    expect(looksLikeLensData({ master_lens_md: 'doc only' })).toBe(false)
    expect(looksLikeLensData(null)).toBe(false)
  })

  it('looksLikeLensData is PRESENCE-typed — an empty string still counts (documented, load-bearing)', () => {
    // This is the semantics its round-2 JSDoc states; a caller wanting "carries any guidance"
    // must use hasSubstantiveLensData instead.
    expect(looksLikeLensData({ brand_voice: '' })).toBe(true)
  })

  it('hasSubstantiveLensData is CONTENT-typed — one fixture per conjunct (string · non-empty · post-trim)', () => {
    expect(hasSubstantiveLensData({ brand_voice: 'real guidance' })).toBe(true)
    expect(hasSubstantiveLensData({ brand_voice: '' })).toBe(false) // non-empty conjunct
    expect(hasSubstantiveLensData({ brand_voice: '   \n ' })).toBe(false) // post-trim conjunct
    expect(hasSubstantiveLensData({ topics_covered: 42 })).toBe(false) // string-typed conjunct
    expect(hasSubstantiveLensData({ master_lens_md: 'doc only' })).toBe(false) // six-field scope
    expect(hasSubstantiveLensData(null)).toBe(false)
    expect(hasSubstantiveLensData({ brand_voice: '', tone_style: 'x' })).toBe(true) // SOME, not EVERY
  })
})
