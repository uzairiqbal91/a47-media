/**
 * ENG-1651 — a read-aloud script keeps no heading lines, and the strip is WIRED where every later pass
 * reads the stripped body. The strip itself is tested in `article-body.test.ts`, the request predicate
 * in `article-text-format.test.ts`; like `pipeline-slop-filter.test.ts`, this asserts the ORDER in the
 * module (the call expressions), since a harness reaching the writer would assert its own mocks.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { GENERATE_FREEFORM_TEXT } from '@/lib/ai/text-prompts'

const PIPELINE = readFileSync(resolve(__dirname, '../pipeline.ts'), 'utf8')

const firstIndex = (needle: string): number => {
  const at = PIPELINE.indexOf(needle)
  expect(at, `pipeline.ts no longer contains ${needle}`).toBeGreaterThan(-1)
  return at
}

describe('ENG-1651 — a read-aloud script\'s headings are taken out of the finished body', () => {
  it('the request is read once from the run\'s format intent, never an article', () => {
    expect(PIPELINE).toMatch(/const isReadAloudText = isTextFormat && isReadAloudTextRequest\(articleRequestContext\)/)
  })

  it('strips the body only for that request, inside the writer step', () => {
    const strip = firstIndex('stripHeadingLines(resolvedBody.body)')
    const gate = PIPELINE.lastIndexOf('if (isReadAloudText) {', strip)
    expect(gate).toBeGreaterThan(-1)
    expect(strip - gate).toBeLessThan(200)
    expect(strip).toBeGreaterThan(firstIndex('stripInlineImagePlaceholders(resolvedBody.body)'))
  })

  it('before the anti-slop seam, the content_outputs insert and the client-idea claim check read the body', () => {
    const strip = firstIndex('stripHeadingLines(resolvedBody.body)')
    expect(strip).toBeLessThan(firstIndex('const seamContext = {'))
    expect(strip).toBeLessThan(firstIndex('clientIdeaClaims({'))
    expect(strip).toBeLessThan(firstIndex(".from('content_outputs')"))
  })

  it('the writer is told a piece read aloud has no headings or bold section labels', () => {
    expect(GENERATE_FREEFORM_TEXT).toMatch(/read aloud[\s\S]*NO\s+headings or section labels/)
    expect(GENERATE_FREEFORM_TEXT).toContain('"**The Spot**"')
  })
})
