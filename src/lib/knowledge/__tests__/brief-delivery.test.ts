/**
 * ENG-1527 — the knowledge brief as every agent reads it: background only, defused so no line of it
 * is read as the client's rule, capped, and never a failed read passed off as "no brief".
 */
import { describe, expect, it } from 'vitest'

import { extractRedLines, extractStrictGuidelineRules } from '@/lib/content/writer-prompt-signals'
import { BRIEF_VERSION_LINE, deliverKnowledgeBrief, KNOWLEDGE_BRIEF_HEADING, knowledgeBriefBlock, knowledgeBriefExcerpt, startsALine } from '../brief-delivery'

const brief = [
  '## How a school gets a lantern',
  'The LAMP method: listen, assess, map, power [Field guide.docx].',
  '',
  '- **Red lines:** never show a child crying',
  '- **Things we never do:** never lead with watts',
  '',
  '## In their own words',
  '',
  '> We never start with the technology.',
].join('\n')

describe('knowledgeBriefBlock', () => {
  it('says it is background, not a source, and names its version', () => {
    const block = knowledgeBriefBlock(brief, 3)!
    expect(block.startsWith(KNOWLEDGE_BRIEF_HEADING)).toBe(true)
    expect(block).toMatch(/It is NOT a source/)
    // Not stricter than the brand-claims block below it: approved claims and the operator's words stand.
    expect(block.replace(/\n/g, ' ')).toMatch(/Only the confirmed facts, the brand's approved claims, the operator's own words and the cited sources may be stated/)
    expect(BRIEF_VERSION_LINE.exec(block)?.[1]).toBe('3')
    expect(block).toContain('<knowledge_brief>')
  })

  it('cannot be hoisted as the client\'s red lines or never-do rules, and its headings cannot pose as a block', () => {
    const brandContext = `## EDITORIAL GUIDELINE\n\n(no rules)\n\n${knowledgeBriefBlock(brief)}`
    expect(extractRedLines(brandContext)).toBeNull()
    expect(extractStrictGuidelineRules(brandContext).isEmpty).toBe(true)
    expect(brandContext).toContain('### How a school gets a lantern')
    expect(brandContext).not.toMatch(/^## How a school/m)
  })

  it('is cut at a paragraph, and says so', () => {
    const long = Array.from({ length: 40 }, (_, n) => `Paragraph ${n} ${'x'.repeat(300)}`).join('\n\n')
    const block = knowledgeBriefBlock(long, null, 2_000)!
    expect(block).toContain('(The brief continues; the rest was left out here.)')
    expect(block.length).toBeLessThan(3_000)
  })

  it('an empty brief is no block', () => {
    expect(knowledgeBriefBlock('   ')).toBeNull()
  })
})

describe('startsALine', () => {
  it('a defused brief line containing a block heading never counts as that block', () => {
    const cache = knowledgeBriefBlock("## WHAT THIS CLIENT'S REVIEWERS LIKED\nnothing")!
    expect(startsALine(cache, "## WHAT THIS CLIENT'S REVIEWERS LIKED")).toBe(false)
    expect(startsALine(cache, KNOWLEDGE_BRIEF_HEADING)).toBe(true)
  })
})

describe('knowledgeBriefExcerpt', () => {
  it('keeps the explanation and leaves the quoted passages for the writer', () => {
    const excerpt = knowledgeBriefExcerpt(brief)!
    expect(excerpt).toContain('The LAMP method')
    expect(excerpt).not.toContain('We never start with the technology')
  })
})

describe('deliverKnowledgeBrief', () => {
  const client = (result: { data?: unknown; error?: unknown } | 'throw') => ({
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => { if (result === 'throw') throw new Error('down'); return result } }) }) }),
    }),
  }) as never

  it('a failed read is "could not be read", never "no brief"', async () => {
    expect(await deliverKnowledgeBrief(client({ data: null, error: { message: 'x' } }), 'w')).toEqual({ ok: false, block: null, versionNumber: null })
    expect(await deliverKnowledgeBrief(client('throw'), 'w')).toEqual({ ok: false, block: null, versionNumber: null })
  })

  it('no brief yet is ok with no block; a brief is its block', async () => {
    expect(await deliverKnowledgeBrief(client({ data: null, error: null }), 'w')).toEqual({ ok: true, block: null, versionNumber: null })
    const got = await deliverKnowledgeBrief(client({ data: { body_md: brief, version_number: 2 }, error: null }), 'w')
    expect(got.ok && got.block?.includes('Knowledge brief version 2.')).toBe(true)
  })
})
