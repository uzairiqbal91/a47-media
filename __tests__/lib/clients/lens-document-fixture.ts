/**
 * Shared fixture for the U13 (ENG-257) onboarding-path tests: a lens DOCUMENT at production
 * scale, carrying exactly the markdown structure the old `sanitizeForPrompt` wrap destroyed —
 * indented list items (whitespace runs ≥ 3, which `\s{3,} → '  '` collapsed), table padding,
 * paragraph breaks — plus a final section past the old flat 20,000 cap, which the old wrap
 * sliced off silently.
 *
 * `LONGEST_LIVE_LENS_DOCUMENT_CHARS` is 19,392; the old caps were a flat 20,000. The fixture is
 * built LONGER than both (and under `LENS_DOCUMENT_MAX_CHARS`), so one document proves all
 * three properties at once: longer than any live lens survives, the old cap's crossing no
 * longer truncates, and the structure arrives byte-intact.
 */
import { LONGEST_LIVE_LENS_DOCUMENT_CHARS } from '@/lib/lens/lens-assembly'

export const FINAL_SECTION_SENTINEL =
  'FINAL_SECTION_SENTINEL — the closing guidance of the longest live lens.'

const OLD_FLAT_CAP = 20_000

const STRUCTURED_PARAGRAPH = [
  'The publication favours short declarative sentences and concrete nouns.',
  '',
  '- primary registers:',
  '    - urgent    but never breathless',
  '    - factual   with named sources',
  '',
  '| Register | Where    |',
  '|----------|----------|',
  '| urgent   | news     |',
  '| wry      | features |',
  '',
].join('\n')

/** ≥ 19,392 chars AND past the old flat 20,000 cap, ending in a findable final section. */
export function buildLongestLiveLensDocument(): string {
  let doc = '# Master Lens\n\n'
  let section = 0
  while (doc.length <= Math.max(LONGEST_LIVE_LENS_DOCUMENT_CHARS, OLD_FLAT_CAP)) {
    section += 1
    doc += `## Section ${section}\n\n${STRUCTURED_PARAGRAPH}\n`
  }
  doc += `## Final Section\n\n${FINAL_SECTION_SENTINEL}\n`
  return doc
}
