import { beforeEach, describe, expect, it, vi } from 'vitest'

const callOpenRouter = vi.fn()

vi.mock('@/lib/ai', () => ({
  callOpenRouter: (...a: unknown[]) => callOpenRouter(...a),
  parseAIResponse: (raw: string) => {
    try {
      return JSON.parse(raw)
    } catch {
      return null
    }
  },
  wrapUserContent: (tag: string, content: string) => `<${tag}>${content}</${tag}>`,
}))

const { checkGuidelineAgainstLens } = await import('../guideline-lens-coherence')

/**
 * ENG-477 — the guideline and the voice guide must agree, and this check BLOCKS the save.
 *
 * Blocking flips which failure mode is dangerous. Most checks here fail closed; this one must fail
 * OPEN, because a provider outage that made the editorial guideline unsaveable would strand every
 * onboarding behind it. So "we found a contradiction" and "we could not check" are separate
 * verdicts, and only the first refuses.
 */

const VOICE = '# Voice guide\n\nNever open with a question.'
const GUIDELINE = '# Guideline\n\nOpen with the reader’s question.'

function returns(contradictions: unknown[]) {
  callOpenRouter.mockResolvedValue(JSON.stringify({ contradictions }))
}

beforeEach(() => {
  callOpenRouter.mockReset()
})

describe('a real contradiction refuses the save', () => {
  it('reports both sides and why they cannot both be followed', async () => {
    returns([
      {
        voiceGuideSays: 'Never open with a question.',
        guidelineSays: 'Open with the reader’s question.',
        why: 'The writer cannot both avoid and require an opening question.',
      },
    ])

    const verdict = await checkGuidelineAgainstLens({
      voiceGuideMarkdown: VOICE,
      guidelineText: GUIDELINE,
    })

    expect(verdict.status).toBe('contradicts')
    if (verdict.status !== 'contradicts') return
    expect(verdict.contradictions).toHaveLength(1)
    expect(verdict.contradictions[0].voiceGuideSays).toContain('Never open')
    expect(verdict.contradictions[0].guidelineSays).toContain('Open with')
  })

  it('is clean when nothing conflicts', async () => {
    returns([])

    expect(
      (await checkGuidelineAgainstLens({ voiceGuideMarkdown: VOICE, guidelineText: GUIDELINE }))
        .status,
    ).toBe('clean')
  })

  it('discards a contradiction missing one of its sides', async () => {
    // Being told something conflicts without being told with what is not actionable — and it would
    // block a save with nothing the operator could do about it.
    returns([
      { voiceGuideSays: 'Never open with a question.', why: 'They disagree.' },
      { guidelineSays: 'Open with a question.', why: 'They disagree.' },
      { voiceGuideSays: ' ', guidelineSays: ' ', why: ' ' },
    ])

    expect(
      (await checkGuidelineAgainstLens({ voiceGuideMarkdown: VOICE, guidelineText: GUIDELINE }))
        .status,
    ).toBe('clean')
  })
})

describe('it must NOT block when it cannot reach a verdict', () => {
  it('reports unavailable when the provider throws', async () => {
    callOpenRouter.mockRejectedValue(new Error('upstream 503'))

    // NOT `contradicts`. An outage that made the guideline unsaveable would strand every
    // onboarding behind a service the operator has no control over.
    expect(
      (await checkGuidelineAgainstLens({ voiceGuideMarkdown: VOICE, guidelineText: GUIDELINE }))
        .status,
    ).toBe('unavailable')
  })

  it('reports unavailable on unparseable output', async () => {
    callOpenRouter.mockResolvedValue('I am not JSON')

    expect(
      (await checkGuidelineAgainstLens({ voiceGuideMarkdown: VOICE, guidelineText: GUIDELINE }))
        .status,
    ).toBe('unavailable')
  })

  it('reports unavailable on the wrong shape', async () => {
    callOpenRouter.mockResolvedValue(JSON.stringify({ issues: [] }))

    expect(
      (await checkGuidelineAgainstLens({ voiceGuideMarkdown: VOICE, guidelineText: GUIDELINE }))
        .status,
    ).toBe('unavailable')
  })

  it('never throws', async () => {
    callOpenRouter.mockImplementation(() => {
      throw new Error('synchronous explosion')
    })

    await expect(
      checkGuidelineAgainstLens({ voiceGuideMarkdown: VOICE, guidelineText: GUIDELINE }),
    ).resolves.toBeTruthy()
  })
})

describe('it does not check what is not there', () => {
  it('passes when there is no guideline yet — the first save must not be blocked', async () => {
    const verdict = await checkGuidelineAgainstLens({
      voiceGuideMarkdown: VOICE,
      guidelineText: '',
    })

    expect(verdict.status).toBe('clean')
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('passes when there is no voice guide to check against', async () => {
    expect(
      (await checkGuidelineAgainstLens({ voiceGuideMarkdown: '', guidelineText: GUIDELINE })).status,
    ).toBe('clean')
    expect(callOpenRouter).not.toHaveBeenCalled()
  })
})

describe('both documents are wrapped for injection safety', () => {
  it('sends each inside its REGISTERED tag', async () => {
    returns([])

    await checkGuidelineAgainstLens({ voiceGuideMarkdown: VOICE, guidelineText: GUIDELINE })

    // `master_lens` and `current_payload` are both already in STRIPPED_TAG_NAMES. Reusing
    // registered tags rather than inventing new ones is the point: an unregistered tag can be
    // closed and escaped from by the document's own text.
    const userPrompt = callOpenRouter.mock.calls[0][1] as string
    expect(userPrompt).toContain('<master_lens>')
    expect(userPrompt).toContain('<current_payload>')
  })

  it('never asks the model to propose replacement wording', async () => {
    returns([])

    await checkGuidelineAgainstLens({ voiceGuideMarkdown: VOICE, guidelineText: GUIDELINE })

    // Which of the client's rules survives is the operator's decision. A model that resolves the
    // conflict by editing one document has made that choice for them.
    const prompt = callOpenRouter.mock.calls[0][0] as string
    expect(prompt).toMatch(/do not suggest replacement wording/i)
  })
})
