import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { buildWriterPromptSpine } from '../writer-prompt-spine'
import { buildLengthLine, buildLensPromptBlock, type ResolvedWriterConstraints } from '@/lib/lens/writer-constraints'
import { redLinesPromptBlock } from '@/lib/content/writer-prompt-signals'

/**
 * ENG-549. The free-form branch is the path every chat user takes, and it was already correct — so
 * the bar for this refactor is that its prompt comes out BYTE-IDENTICAL. A spine that quietly
 * reshapes a working prompt would be a silent change to every client's writer, which is the class
 * of thing this whole ticket exists to stop.
 */

const LENS = '## Brand voice\n\nMeasured, plain, never breathless.'

const CONSTRAINTS: ResolvedWriterConstraints = {
  constraints: {
    maxSentenceWords: 20,
    maxParagraphSentences: 4,
    forbidBodyQuestions: true,
    forbidBodyExclamations: true,
    questionExemption: null,
    exclamationExemption: null,
    derivedFields: [],
  },
  provenance: 'confirmed',
  confirmationCoverage: 'complete',
  confirmedForVersionId: '00000000-0000-4000-8000-000000000001',
  articleLength: { min: 600, max: 800 },
  targetArticleWords: 700,
}

const GUIDELINE = `## §15

- **Red lines (will not cross even for traffic):** Never make price predictions.
- **Recurring operational rules:** Keep it plain.`

const BASE = {
  protectedTopicPrompt: 'Stay on the topic below.',
  articleTitle: 'Gulf oil holds near $80',
  articleContent: 'Brent traded sideways through the week.',
  verifiedEvidence: '## VERIFIED SOURCE EXCERPTS\nan excerpt\n',
  angleContext: '## SELECTED ANGLE\nthe angle\n',
  storyboardBlock: '\n## NARRATIVE OUTLINE\n{"a":1}\n',
  lensMarkdown: LENS,
  writerConstraints: CONSTRAINTS,
  brandContext: GUIDELINE,
  lengthLine: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
  framedRedLines: redLinesPromptBlock(GUIDELINE),
  formatSection: '## REQUESTED FORMAT\na short explainer',
  extraDirectives: '## OPERATOR DIRECTION\nkeep it warm',
  closingInstruction: 'Write the piece. Return the JSON shape defined in your system prompt.',
}

/** The free-form branch's template, exactly as it read before the spine existed. */
function legacyFreeform(o: typeof BASE): string {
  return `
${o.protectedTopicPrompt}

---

## SOURCE ARTICLE
**Title:** ${o.articleTitle}

${o.articleContent}

---
${o.verifiedEvidence}${o.angleContext}
${o.storyboardBlock}
## CREATOR LENS
${buildLensPromptBlock(o.lensMarkdown, o.writerConstraints)}
${o.brandContext ? `\n${o.brandContext}\n` : ''}
---

${o.formatSection}
${o.lengthLine}
${o.extraDirectives}
${o.framedRedLines}
---

${o.closingInstruction}
`.trim()
}

describe('the free-form prompt is unchanged by the refactor', () => {
  it('renders BYTE-IDENTICALLY to the pre-spine template', () => {
    expect(buildWriterPromptSpine(BASE)).toBe(legacyFreeform(BASE))
  })

  it('stays identical for a workspace with NO confirmed length', () => {
    // Including the blank line the empty part leaves. Dropping it would be neater and would also be
    // a byte change to the prompt every chat user's writer receives — a cosmetic improvement
    // smuggled inside a refactor.
    const noLength = { ...BASE, lengthLine: '' }
    expect(buildWriterPromptSpine(noLength)).toBe(legacyFreeform(noLength))
  })

  it('stays identical for a workspace with no red lines and no directives', () => {
    const bare = { ...BASE, brandContext: '## §15\n\n- **Recurring operational rules:** Keep it plain.', framedRedLines: '', extraDirectives: '' }
    expect(buildWriterPromptSpine(bare)).toBe(legacyFreeform(bare))
  })
})

describe('what every caller now gets, whether it remembered to or not', () => {
  const spine = buildWriterPromptSpine(BASE)

  it('carries the lens, the constraint block and the guideline', () => {
    expect(spine).toContain(LENS)
    expect(spine).toContain('max_sentence_words: 20')
    expect(spine).toContain(GUIDELINE)
  })

  it('carries the FRAMED red lines, not just the rules in prose', () => {
    // The gap on the format-spec branch: the rules arrived inside the guideline, the framing that
    // marks them absolute — and explains how to honour them without dropping a fact — did not.
    expect(spine).toContain('ABSOLUTE, NOT NEGOTIABLE')
    expect(spine).toContain('RE-ATTRIBUTE it')
  })

  it('carries the length line', () => {
    expect(spine).toContain('600-800 words')
  })
})

describe('absent parts leave no residue', () => {
  it('omits the framed red lines entirely when the client states none', () => {
    const noRules = { ...BASE, framedRedLines: '' }
    const out = buildWriterPromptSpine(noRules)
    expect(out).not.toContain('ABSOLUTE, NOT NEGOTIABLE')
    expect(out).not.toContain('RE-ATTRIBUTE it')
  })

  it('omits the directives block when there is none', () => {
    const out = buildWriterPromptSpine({ ...BASE, extraDirectives: '' })
    expect(out).not.toContain('OPERATOR DIRECTION')
  })

  it('handles a workspace with no lens and no guideline at all', () => {
    const bare = buildWriterPromptSpine({ ...BASE, brandContext: null, lengthLine: '', framedRedLines: '', extraDirectives: '' })
    expect(bare).toContain('## SOURCE ARTICLE')
    expect(bare).not.toContain('undefined')
    expect(bare).not.toContain('null')
  })
})

describe('the format section stays the caller\'s own', () => {
  it('does not describe a spec as a request, or the reverse', () => {
    // The two are genuinely different documents. Collapsing them is how a spec gets announced to the
    // model as "the operator asked for this".
    const spec = buildWriterPromptSpine({
      ...BASE,
      formatSection: '## FORMAT SPECIFICATION\nFormat: LinkedIn Post\n{"slides":1}',
      // Both empty here only to isolate the format section; what the real call site sends on a
      // social spec is asserted in its own describe below.
      framedRedLines: '',
      lengthLine: '',
      extraDirectives: '',
    })
    expect(spec).toContain('## FORMAT SPECIFICATION')
    expect(spec).not.toContain('## REQUESTED FORMAT')
  })
})


describe('a social format gets the FRAME but neither the band nor the "run long" licence', () => {
  // ENG-549 review round 2. This spine also serves `Tweet Thread N` (280 characters, "no
  // exceptions") and `LinkedIn Post` (150 words, "strict"), and nothing downstream clamps either —
  // an overrun reaches the publish call. So the call site sends the block on its `hard_limit`
  // posture and sends no length line at all.
  //
  // Round 1 of this review withheld the whole block on these formats. That threw away the frame —
  // "these rules are ABSOLUTE" and the entire RE-ATTRIBUTE section — to avoid ONE sentence, when the
  // frame is the thing this ticket was opened to deliver and is as true of a tweet as of an article.
  const social = buildWriterPromptSpine({
    ...BASE,
    formatSection: '## FORMAT SPECIFICATION\nFormat: Tweet Thread 8\n{"tweets":8}',
    lengthLine: '',
    framedRedLines: redLinesPromptBlock(GUIDELINE, 'hard_limit'),
    extraDirectives: '',
  })

  it('never tells the writer to let the piece run long', () => {
    expect(social).not.toContain('let the piece run long')
  })

  it('never claims a word band it is not checked against', () => {
    // The guideline check declines these formats with `not_article_format`, so "checked against it"
    // would simply be false for them.
    expect(social).not.toContain('checked against it')
    expect(social).not.toContain('600-800 words')
  })

  it('DOES carry the framing that makes a client rule absolute', () => {
    expect(social).toContain('ABSOLUTE, NOT NEGOTIABLE')
    expect(social).toContain('RE-ATTRIBUTE it')
    expect(social).toMatch(/never by overrunning a stated maximum/)
  })

  it('still carries the lens, the constraints and the guideline', () => {
    expect(social).toContain(LENS)
    expect(social).toContain('max_sentence_words: 20')
    expect(social).toContain(GUIDELINE)
  })
})

describe('BOTH text branches send the frame — the gap this ticket was opened to close', () => {
  // A source scan, for the reason `pipeline-writer-reads-evidence.test.ts` states: exercising these
  // branches needs the whole angles → storyboard → AI flow mocked, and the invariant is about what
  // the prompt is BUILT FROM. The failure mode being pinned is a branch that simply passes '' —
  // which is what this branch effectively did for its whole life, and what round 1 of the ENG-549
  // review re-introduced while trying to avoid one unsafe sentence.
  const source = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
  const start = source.indexOf('export async function generateContentForRun')
  const body = source.slice(start, source.indexOf('\nexport ', start + 1))

  it('has exactly two spine calls, and NEITHER passes an empty red-lines block', () => {
    const calls = body.match(/buildWriterPromptSpine\(\{[\s\S]*?\n      \}\)/g) ?? []
    expect(calls.length, 'two text branches build from the spine').toBe(2)
    for (const call of calls) {
      expect(call, 'a spine call must send the framed red lines').toMatch(/framedRedLines: redLinesPromptBlock\(/)
      expect(call).not.toMatch(/framedRedLines: '',/)
    }
  })

  it('never authorises running long where a maximum has been STATED', () => {
    // The posture answers one question — does a stated maximum apply — and the two sites answer it
    // differently because their formats differ, not because the branches do.
    //
    // Both wrong axes were tried. Keying it per BRANCH (round 3) told a chat-requested caption to
    // run long. Keying it on `isArticleTextFormat` at both sites (round 4) was worse in the other
    // direction: on the format-spec branch that predicate is true for exactly `Blog Post Long` and
    // `Blog Post Short` — "1000 words MAX (count them — strict)" and "500 words MAX, strict limit" —
    // so the formats with the strictest stated caps were the ones told to run long. Round 5.
    const postures = body.match(/redLinesPromptBlock\(brandContext[^)]*\)/g) ?? []
    expect(postures.length, 'both spine calls send the block').toBe(2)

    // The format-spec branch: every format it serves states its own maximum, so no exceptions.
    expect(postures).toContain("redLinesPromptBlock(brandContext, 'hard_limit')")
    // The free-form branch: no format spec and no stated maximum for an article, so it keeps the
    // wording every chat article already receives — and a non-article on the same branch does not.
    expect(postures).toContain("redLinesPromptBlock(brandContext, isArticleTextFormat ? 'may_run_long' : 'hard_limit')")

    // Nothing may reach a writer of a stated-maximum format saying "run long".
    expect(postures.some((p) => p === 'redLinesPromptBlock(brandContext)')).toBe(false)
  })
})
