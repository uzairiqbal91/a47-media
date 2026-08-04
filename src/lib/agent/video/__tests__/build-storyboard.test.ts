/**
 * U5 — the agent multi-scene storyboard generator: scene-list shape, clamping, and malformed-JSON retry.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const callOpenRouterMock = vi.fn()
vi.mock('@/lib/ai/openrouter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/openrouter')>('@/lib/ai/openrouter')
  return { ...actual, callOpenRouter: (...a: unknown[]) => callOpenRouterMock(...a) }
})

import { buildAgentStoryboard, StoryboardError, MAX_SCENES } from '@/lib/agent/video/build-storyboard'
import { hasFilteredMarker } from '@/lib/content/slop/record'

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
