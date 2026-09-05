/**
 * U5 — the agent multi-scene storyboard generator: scene-list shape, clamping, and malformed-JSON retry.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const callOpenRouterMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/openrouter')>('@/lib/ai/openrouter')
  return { ...actual, callOpenRouter: (...a: unknown[]) => callOpenRouterMock(...a) }
})

import { GUIDELINE_SLOT_MAX_CHARS, LONGEST_LIVE_GUIDELINE_CHARS } from '@/lib/brand/brand-brief'
import { buildAgentStoryboard, StoryboardError, MAX_SCENES } from '@/lib/agent/video/build-storyboard'
import { hasFilteredMarker } from '@/lib/content/slop/record'
import { LENS_BRIEF_MAX_CHARS } from '@/lib/lens/lens-brief'
import { FIDELITY_SAMPLE_HEADING, FIDELITY_SAMPLE_TAG } from '@/lib/lens/fidelity-sample'

const baseInput = {
  prompt: 'A 30-second brand film about a new coffee blend',
  aspectRatio: '9:16' as const,
  visualStyle: 'cinematic' as const,
  contentLanguage: 'en',
  // Required now: opting the seam out has to be written down, not achieved by omission.
  clientWorkspaceId: null,
  slopFilterClient: null,
}

beforeEach(() => vi.clearAllMocks())

describe('buildAgentStoryboard', () => {
  it('parses a valid model response into ordered, clamped sections', async () => {
    callOpenRouterMock.mockResolvedValue(
      JSON.stringify({
        scenes: [
          { title: 'Dawn', imagePrompt: 'A misty coffee farm at dawn.', narration: 'It starts on a hillside.', durationSec: 6 },
          { title: 'Roast', imagePrompt: 'Beans tumbling in a roaster.', narration: 'Then the roast.', durationSec: 7 },
        ],
      }),
    )
    const { sections } = await buildAgentStoryboard(baseInput)
    expect(sections).toHaveLength(2)
    expect(sections.map((scene) => scene.scene_id)).toEqual([
      expect.stringMatching(/^[0-9a-f-]{36}$/),
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    ])
    expect(new Set(sections.map((scene) => scene.scene_id)).size).toBe(2)
    expect(sections[0]).toMatchObject({ title: 'Dawn', duration: 6, narration: 'It starts on a hillside.' })
    expect(sections[0].image_prompt).toBe('A misty coffee farm at dawn.')
    expect(callOpenRouterMock).toHaveBeenCalledTimes(1)
  })

  it('clamps out-of-range durations to whole seconds in [4,10] and caps scene count', async () => {
    const scenes = Array.from({ length: 9 }, (_v, i) => ({
      title: `S${i}`,
      imagePrompt: `Prompt ${i}`,
      narration: `Narration ${i}`,
      durationSec: i === 0 ? 1.4 : i === 1 ? 20 : 6.6,
    }))
    callOpenRouterMock.mockResolvedValue(JSON.stringify({ scenes }))
    const { sections } = await buildAgentStoryboard(baseInput)
    expect(sections.length).toBe(MAX_SCENES) // capped
    expect(sections[0].duration).toBe(4) // 1.4 → min 4
    expect(sections[1].duration).toBe(10) // 20 → max 10
    expect(sections[2].duration).toBe(7) // 6.6 → round 7
    expect(Number.isInteger(sections[2].duration)).toBe(true)
  })

  it('retries a malformed response, then succeeds', async () => {
    callOpenRouterMock
      .mockResolvedValueOnce('not json at all {{{')
      .mockResolvedValueOnce(JSON.stringify({ scenes: [{ title: 'S', imagePrompt: 'P', narration: 'N', durationSec: 5 }] }))
    const { sections } = await buildAgentStoryboard(baseInput)
    expect(sections).toHaveLength(1)
    expect(callOpenRouterMock).toHaveBeenCalledTimes(2)
  })

  it('throws StoryboardError when every attempt is malformed (no partial spend)', async () => {
    callOpenRouterMock.mockResolvedValue('garbage')
    await expect(buildAgentStoryboard(baseInput)).rejects.toBeInstanceOf(StoryboardError)
    expect(callOpenRouterMock).toHaveBeenCalledTimes(2) // STORYBOARD_ATTEMPTS
  })

  it('throws on an empty prompt before calling the model', async () => {
    await expect(buildAgentStoryboard({ ...baseInput, prompt: '   ' })).rejects.toBeInstanceOf(StoryboardError)
    expect(callOpenRouterMock).not.toHaveBeenCalled()
  })

  it('instructs narration in the workspace content language and image prompts in English', async () => {
    callOpenRouterMock.mockResolvedValue(JSON.stringify({ scenes: [{ title: 'S', imagePrompt: 'P', narration: 'N', durationSec: 5 }] }))
    await buildAgentStoryboard({ ...baseInput, contentLanguage: 'ms' })
    const [system] = callOpenRouterMock.mock.calls[0] as [string, string, unknown]
    expect(system).toMatch(/Malay/)
    expect(system).toMatch(/ENGLISH/)
  })
})

/**
 * U13 (ENG-257 / D7) — the `<BRAND_VOICE>` slot's bound is the DERIVED brief budget, cut at a
 * structure boundary. The flat `.slice(0, 800)` this replaces was the fixed-length lens
 * truncation KTD12 forbids: it cut mid-token, and the number moved with nothing.
 */
describe('the <BRAND_VOICE> slot carries a bounded, boundary-cut brief — never a flat slice', () => {
  const ONE_SCENE = JSON.stringify({ scenes: [{ title: 'S', imagePrompt: 'P', narration: 'N', durationSec: 5 }] })

  function brandSlot(): string {
    const [, user] = callOpenRouterMock.mock.calls[0] as [string, string, unknown]
    const m = /<BRAND_VOICE>\n([\s\S]*?)\n<\/BRAND_VOICE>/.exec(user)
    expect(m).not.toBeNull()
    return m![1]
  }

  it('passes a within-budget brief through unchanged', async () => {
    callOpenRouterMock.mockResolvedValue(ONE_SCENE)
    await buildAgentStoryboard({ ...baseInput, brandContext: 'Tone: urgent and factual.' })
    expect(brandSlot()).toBe('Tone: urgent and factual.')
  })

  it('cuts an over-long brandContext at a boundary, inside the derived budget, never mid-token', async () => {
    // ONE 13-char token, so no flat cut at any multiple-of-anything offset can masquerade as a
    // boundary cut (a first draft used a 39-char word cycle, and the planted `.slice(0, 800)`
    // landed on a word boundary by pure alignment — a vacuous conjunct, caught by mutation).
    const WORD = 'incorruptible'
    const long = `${WORD} `.repeat(150).trim() // ~2,100 chars, over every bound in play
    callOpenRouterMock.mockResolvedValue(ONE_SCENE)
    await buildAgentStoryboard({ ...baseInput, brandContext: long })
    const slot = brandSlot()
    expect(slot.length).toBeLessThanOrEqual(LENS_BRIEF_MAX_CHARS)
    // The bound in force must be the DERIVED one: a boundary cut wastes at most one token+space,
    // so with input this long the slot fills to within 20 chars of the budget. The planted flat
    // 800 fails this regardless of where its cut lands.
    expect(slot.length).toBeGreaterThan(LENS_BRIEF_MAX_CHARS - 20)
    // Every emitted token is the whole word — a mid-token cut ships a fragment.
    for (const token of slot.split(/\s+/).filter(Boolean)) {
      expect(token).toBe(WORD)
    }
  })

  it('omits the block entirely when there is no brand context', async () => {
    callOpenRouterMock.mockResolvedValue(ONE_SCENE)
    await buildAgentStoryboard({ ...baseInput, brandContext: null })
    const [, user] = callOpenRouterMock.mock.calls[0] as [string, string, unknown]
    expect(user).not.toContain('<BRAND_VOICE>')
  })

  // ─── Round 2: the defensive clamp is TAG-AWARE, not plain clampToBoundary ───
  // This clamp exists precisely for callers that are NOT buildLensVoiceBrief, and those are the
  // callers that might hand ASSEMBLED lens text — so a cut landing inside the fidelity-sample
  // wrapper must drop the fragment here too, never ship an opened wrapper with no close.

  it('a cut inside a fidelity-sample block drops the fragment — no torn wrapper in the slot', async () => {
    const assembledLike =
      `${'Tone guidance for the masthead. '.repeat(10)}\n\n` +
      `${FIDELITY_SAMPLE_HEADING}\n\n` +
      `STYLE DEMONSTRATION ONLY — match the rhythm, never the facts.\n\n` +
      `<${FIDELITY_SAMPLE_TAG}>\n${'Sample sentence. '.repeat(120)}\n</${FIDELITY_SAMPLE_TAG}>\n`
    callOpenRouterMock.mockResolvedValue(ONE_SCENE)
    await buildAgentStoryboard({ ...baseInput, brandContext: assembledLike })
    const slot = brandSlot()
    expect(slot).not.toContain(`<${FIDELITY_SAMPLE_TAG}`)
    expect(slot).not.toContain('STYLE DEMONSTRATION')
    expect(slot.startsWith('Tone guidance for the masthead.')).toBe(true)
  })

  it('a brand context that is ONLY a torn block omits the <BRAND_VOICE> slot entirely', async () => {
    const tornOnly =
      `${FIDELITY_SAMPLE_HEADING}\n\n` +
      `STYLE DEMONSTRATION ONLY — match the rhythm, never the facts.\n\n` +
      `<${FIDELITY_SAMPLE_TAG}>\n${'Sample sentence. '.repeat(120)}`
    callOpenRouterMock.mockResolvedValue(ONE_SCENE)
    await buildAgentStoryboard({ ...baseInput, brandContext: tornOnly })
    const [, user] = callOpenRouterMock.mock.calls[0] as [string, string, unknown]
    expect(user).not.toContain('<BRAND_VOICE>')
  })
})

/**
 * THE SEAM MUST BE ENTERED, not merely importable.
 *
 * Every case above passes `slopFilterClient: null`, which short-circuits `filterNarration` at its
 * first line — so the `filterFieldsAtSeam` call and the `filtered.values[i]` -> section index
 * mapping were dead code under test. Proved by mutation: replacing `filtered.values[i]` with
 * `filtered.values[0]` (scene 1's narration copied onto every scene) and hard-disabling the seam
 * entirely were BOTH green at 379/379. The module-graph check proves an import exists; it says
 * nothing about whether the call runs.
 */
describe('the agent-video seam actually runs when a client is supplied', () => {
  const threeScenes = {
    scenes: [
      { title: 'One', imagePrompt: 'A misty coffee farm at dawn.', narration: 'Alpha utilized a tool.', durationSec: 6 },
      { title: 'Two', imagePrompt: 'Beans tumbling in a roaster.', narration: 'Bravo delved into the roast.', durationSec: 6 },
      { title: 'Three', imagePrompt: 'A cup on a counter.', narration: 'Charlie leveraged the blend.', durationSec: 6 },
    ],
  }

  const withFilter = { ...baseInput, slopFilterClient: {} as never, clientWorkspaceId: null }

  it('keeps each scene’s OWN narration — an index collapse must not pass', async () => {
    callOpenRouterMock.mockResolvedValue(JSON.stringify(threeScenes))
    const out = await buildAgentStoryboard(withFilter)
    expect(out.sections.map((s) => s.narration)).toEqual([
      'Alpha utilized a tool.',
      'Bravo delved into the roast.',
      'Charlie leveraged the blend.',
    ])
  })

  it('returns the seam’s metadata, so the seam demonstrably executed', async () => {
    callOpenRouterMock.mockResolvedValue(JSON.stringify(threeScenes))
    const out = await buildAgentStoryboard(withFilter)
    // Under the shipped detect-only config nothing is edited, but the seam still writes its record
    // and marker — which is the only way to tell "ran and found nothing" from "never ran".
    expect(out.slopFilterMetadata).not.toBeNull()
    expect(hasFilteredMarker(out.slopFilterMetadata, 'agent-video-script')).toBe(true)
  })

  it('returns null metadata when the caller explicitly opts out', async () => {
    callOpenRouterMock.mockResolvedValue(JSON.stringify(threeScenes))
    const out = await buildAgentStoryboard(baseInput)
    expect(out.slopFilterMetadata).toBeNull()
  })
})

/**
 * ENG-481 round 2 — the client's rules reach the video script, as they reach every other format's
 * words. Same bound and boundary-aware clamp as the brand brief; absent when there are none.
 */
describe('the <EDITORIAL_RULES> slot carries the guideline', () => {
  const ONE_SCENE = JSON.stringify({ scenes: [{ title: 'S', imagePrompt: 'P', narration: 'N', durationSec: 5 }] })

  function userPrompt(): string {
    const [, user] = callOpenRouterMock.mock.calls[0] as [string, string, unknown]
    return user
  }

  it('passes the guideline through inside its own tag, after the brand voice', async () => {
    callOpenRouterMock.mockResolvedValue(ONE_SCENE)
    await buildAgentStoryboard({
      ...baseInput,
      brandContext: 'Tone: urgent and factual.',
      guidelineContext: '## Never\n- promise a payout amount',
    })
    const user = userPrompt()
    const m = /<EDITORIAL_RULES>\n([\s\S]*?)\n<\/EDITORIAL_RULES>/.exec(user)
    expect(m).not.toBeNull()
    expect(m![1]).toContain('promise a payout amount')
    expect(user.indexOf('<BRAND_VOICE>')).toBeLessThan(user.indexOf('<EDITORIAL_RULES>'))
  })

  it('omits the block when there is no guideline', async () => {
    callOpenRouterMock.mockResolvedValue(ONE_SCENE)
    await buildAgentStoryboard({ ...baseInput, guidelineContext: null })
    expect(userPrompt()).not.toContain('<EDITORIAL_RULES>')
  })

  it('carries a REAL-SIZED rulebook whole — the bound is the guideline’s, not the lens brief’s', async () => {
    // The defect this pins: the first cut clamped with `LENS_BRIEF_MAX_CHARS` (948, derived from
    // the longest live lens CARD SUMMARY), so a 4,000-character guideline arrived about a fifth
    // read while the Brand Setup page told the operator that video scripts read the rules.
    // `LONGEST_LIVE_GUIDELINE_CHARS` is the measured prod maximum; a guideline that size must
    // survive intact, last rule included.
    callOpenRouterMock.mockResolvedValue(ONE_SCENE)
    const lastRule = 'Never promise a payout amount.'
    const filler = 'Rule: name the takaful operator, never the insurer. '
    const guideline =
      `## Editorial rules\n` +
      filler.repeat(Math.ceil(LONGEST_LIVE_GUIDELINE_CHARS / filler.length)) +
      `\n${lastRule}`
    expect(guideline.length).toBeGreaterThanOrEqual(LONGEST_LIVE_GUIDELINE_CHARS)
    expect(guideline.length).toBeLessThanOrEqual(GUIDELINE_SLOT_MAX_CHARS)

    await buildAgentStoryboard({ ...baseInput, guidelineContext: guideline })

    const m = /<EDITORIAL_RULES>\n([\s\S]*?)\n<\/EDITORIAL_RULES>/.exec(userPrompt())
    expect(m).not.toBeNull()
    expect(m![1]).toContain(lastRule)
    expect(m![1].length).toBeGreaterThan(LENS_BRIEF_MAX_CHARS)
  })

  it('still clamps a rulebook past the ceiling, at a boundary rather than mid-word', async () => {
    callOpenRouterMock.mockResolvedValue(ONE_SCENE)
    const oversized = 'A complete sentence about the rules. '.repeat(1000)
    await buildAgentStoryboard({ ...baseInput, guidelineContext: oversized })
    const m = /<EDITORIAL_RULES>\n([\s\S]*?)\n<\/EDITORIAL_RULES>/.exec(userPrompt())
    expect(m![1].length).toBeLessThanOrEqual(GUIDELINE_SLOT_MAX_CHARS)
    expect(m![1]).toMatch(/[.\s]$|rules\.$/)
  })
})
