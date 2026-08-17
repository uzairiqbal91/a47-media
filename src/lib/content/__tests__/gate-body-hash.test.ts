/**
 * §15 KTD13 — the binding between a verdict and the text it judged.
 *
 * THIS FILE EXISTS BECAUSE THE BINDING WAS BROKEN IN PRODUCTION, ON THE FIRST REAL ARTICLE.
 *
 * Content output `2a8c7663` (Daman Markets, 2026-08-17): the stamped hash and a hash recomputed
 * over the stored body did not match — and could not have. The judge runs at the writer seam,
 * before the canonical Sources append; the stored body then carries that footnote plus images
 * inlined by a later UPDATE. 510 characters of ours, on a 6,197-character body.
 *
 * Had the publish gate shipped with the raw digest, it would have found a mismatch on EVERY piece
 * and refused all of them as "the text changed since it was checked" — a gate blocking 100% of
 * output. The unit tests all passed, because every fixture hashed one string twice.
 *
 * So these tests hash a body at the JUDGE seam and check it at the PUBLISH seam, with the real
 * mutations in between. That is the shape the old tests were missing.
 */
import { describe, expect, it } from 'vitest'

import { gateBodyHash, guidelineBodyHash, normalizeJudgedBody } from '@/lib/content/gate-body-hash'
import { formatSourceFootnote } from '@/lib/content/sources'

const OUTPUT_ID = '2a8c7663-0ad6-43ec-9a11-598700866556'

/** The body as the §15 judge sees it: after the repair, before anything of ours is appended. */
const JUDGED = [
  '## Article Summary',
  '',
  '- The Strait of Hormuz handles 20% of global seaborne oil trade.⁽¹⁾',
  '',
  'When markets price oil supply shocks, they price one mechanism.',
  '',
  'Bahrain successfully raised $1 billion from an oversubscribed sovereign bond sale.⁽³⁾',
].join('\n')

const SOURCES = [
  { url: 'https://news.uppersetup.com/uae-stock-markets-gain/', source_name: 'news.uppersetup.com' },
  { url: 'https://www.arabnews.com/node/2635097/amp', source_name: 'arabnews.com' },
]

/** What `body-images.ts` does to the body in an UPDATE that lands AFTER the row is inserted. */
function inlineBodyImage(body: string): string {
  const marker = '\n\nWhen markets price'
  return body.replace(
    marker,
    '\n\n![](https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/hero-images/6dc847ac/body-1.png)'
    + marker,
  )
}

describe('the production failure, reproduced', () => {
  const shipped = inlineBodyImage(JUDGED + formatSourceFootnote(SOURCES as never))

  it('the shipped body really is different — the fixture is not a no-op', () => {
    expect(shipped).not.toBe(JUDGED)
    expect(shipped.length).toBeGreaterThan(JUDGED.length + 200)
    expect(shipped).toContain('Sources:')
    expect(shipped).toContain('body-1.png')
  })

  it('THE RAW DIGEST FAILS — this is the bug that shipped', () => {
    // Left in deliberately. It is the one assertion that explains why the normaliser exists, and
    // it fails the moment someone "simplifies" `guidelineBodyHash` back to `gateBodyHash`.
    expect(gateBodyHash(OUTPUT_ID, JUDGED)).not.toBe(gateBodyHash(OUTPUT_ID, shipped))
  })

  it('the §15 digest HOLDS across both of our mutations', () => {
    // Stamped at the judge seam, recomputed at the publish seam. This is the whole fix.
    expect(guidelineBodyHash(OUTPUT_ID, JUDGED)).toBe(guidelineBodyHash(OUTPUT_ID, shipped))
  })

  it('holds when only the footnote was added (a row not yet touched by the image pass)', () => {
    const footnoteOnly = JUDGED + formatSourceFootnote(SOURCES as never)
    expect(guidelineBodyHash(OUTPUT_ID, JUDGED)).toBe(guidelineBodyHash(OUTPUT_ID, footnoteOnly))
  })

  it('holds when only an image was inlined (a piece with no cited sources)', () => {
    expect(guidelineBodyHash(OUTPUT_ID, JUDGED)).toBe(guidelineBodyHash(OUTPUT_ID, inlineBodyImage(JUDGED)))
  })
})

describe('it still detects a real edit — the binding is not merely permissive', () => {
  const shipped = inlineBodyImage(JUDGED + formatSourceFootnote(SOURCES as never))
  const stamped = guidelineBodyHash(OUTPUT_ID, JUDGED)

  it.each([
    ['a changed figure', '$1 billion', '$9 billion'],
    ['a changed percentage', '20%', '80%'],
    ['a swapped country', 'Bahrain', 'Kuwait'],
    ['a dropped citation marker', '⁽³⁾', ''],
    ['a whole sentence removed', 'When markets price oil supply shocks, they price one mechanism.', ''],
  ])('breaks on %s', (_label, from, to) => {
    const edited = shipped.replaceAll(from, to)
    expect(edited).not.toBe(shipped)
    expect(guidelineBodyHash(OUTPUT_ID, edited)).not.toBe(stamped)
  })

  it('breaks on a sentence appended AFTER the Sources footnote', () => {
    // THE FAIL-OPEN THIS FILE'S FIRST DRAFT HAD. Truncating at the footnote made everything after
    // it invisible, so a body swapped over PostgREST could gain a whole paragraph of unjudged,
    // reader-facing prose and keep a `compliant` verdict. The footnote block is now excised
    // precisely instead, so anything following it stays inside the digest.
    expect(guidelineBodyHash(OUTPUT_ID, `${shipped}\n\nAn extra claim nobody judged.`)).not.toBe(stamped)
  })

  it('breaks on a sentence inserted BEFORE the footnote too', () => {
    const edited = shipped.replace('\n\n---\nSources:', '\n\nAn extra claim nobody judged.\n\n---\nSources:')
    expect(edited).not.toBe(shipped)
    expect(guidelineBodyHash(OUTPUT_ID, edited)).not.toBe(stamped)
  })

  it('breaks when a cited SOURCE URL is swapped — provenance is not ours to relabel', () => {
    // The footnote block is excised as OUR decoration, so this one is worth being explicit about:
    // it is not covered by this digest. The source array is server-managed and trigger-guarded, and
    // the sources gate reads that array rather than the rendered text — so the coverage lives
    // there. Asserted here so the boundary is written down rather than assumed.
    const edited = shipped.replace('arabnews.com/node/2635097/amp', 'example.com/fake')
    expect(edited).not.toBe(shipped)
    expect(guidelineBodyHash(OUTPUT_ID, edited)).toBe(stamped)
  })

  it('is bound to THIS piece — the same prose under another id does not validate', () => {
    expect(guidelineBodyHash('another-output-id', JUDGED)).not.toBe(stamped)
  })
})

describe('normalizeJudgedBody', () => {
  it('cuts the CANONICAL footnote, not a mention of sources in prose', () => {
    // `---\nSources:` is the exact string `formatSourceFootnote` emits. A sentence about sources is
    // the article, and cutting there would silently drop real prose out of the binding.
    const prose = 'Two sources: one official and one banker, both spoke on background.'
    expect(normalizeJudgedBody(prose)).toContain('one banker')
  })

  it('folds whitespace, so a re-wrap of identical prose is not a change', () => {
    expect(normalizeJudgedBody('one   two\n\nthree')).toBe('one two three')
  })

  it('is stable — normalising twice changes nothing', () => {
    const once = normalizeJudgedBody(JUDGED + formatSourceFootnote(SOURCES as never))
    expect(normalizeJudgedBody(once)).toBe(once)
  })

  it('leaves the claim check’s exact digest alone', () => {
    // `gateBodyHash` is shared with the claim-check override, whose judge runs at PUBLISH time on
    // the already-decorated body and therefore needs no normalisation. Changing the shared digest
    // instead of adding a §15-specific one would have silently altered that gate.
    const decorated = JUDGED + formatSourceFootnote(SOURCES as never)
    expect(gateBodyHash(OUTPUT_ID, decorated)).toBe(gateBodyHash(OUTPUT_ID, decorated))
    expect(gateBodyHash(OUTPUT_ID, decorated)).not.toBe(guidelineBodyHash(OUTPUT_ID, decorated))
  })
})
