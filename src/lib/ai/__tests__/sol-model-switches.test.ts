/**
 * ENG-848 round 2 — three jobs moved to GPT-6 Sol with thinking off, and the neighbours that did NOT.
 *
 * Where a job can be reached cheaply it is read on the WIRE (real `callOpenRouter`, stubbed `fetch`),
 * for the reason `text-models-wiring.test.ts` gives: a dropped `model` or `reasoning` key only shows
 * in the request body. The writer branches of `generateContentForRun` are pinned on the source, as
 * the sibling pipeline seam tests do — reaching them behaviourally needs a run, a storyboard, a lens
 * version and a format spec, and a harness mocking all four asserts its own mocks.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_TEXT_MODEL } from '../openrouter'
import {
  AUDIO_WRITER_SETTINGS,
  CHAT_AGENT_SETTINGS,
  RESEARCH_SYNTHESIS_SETTINGS,
  VIDEO_STORYBOARD_SETTINGS,
  WRITER_TEXT_MODEL,
} from '../text-models'

const SOL_NO_REASONING = { model: 'openai/gpt-6-sol', reasoning: { effort: 'none' } }

function okResponse(content: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      id: 'gen-1',
      model: 'test-model',
      choices: [{ message: { content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }),
  }
}

let fetchMock: ReturnType<typeof vi.fn>
function sentBodies(): Array<Record<string, unknown>> {
  return fetchMock.mock.calls
    .map((call) => JSON.parse(((call[1] as { body?: string } | undefined)?.body) ?? '{}') as Record<string, unknown>)
    .filter((body) => Array.isArray(body.messages))
}

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test-key'
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the three ENG-848 round-2 settings', () => {
  it.each([
    ['research synthesis', RESEARCH_SYNTHESIS_SETTINGS],
    ['audio writer', AUDIO_WRITER_SETTINGS],
    ['video storyboard', VIDEO_STORYBOARD_SETTINGS],
  ])('%s is GPT-6 Sol with reasoning off — the arm Andre approved', (_label, settings) => {
    expect(settings).toEqual(SOL_NO_REASONING)
  })

  it('the chat assistant is still Sonnet 4.5, no reasoning field, until the widen_search guard lands', () => {
    expect(CHAT_AGENT_SETTINGS).toEqual({ model: 'anthropic/claude-sonnet-4.5' })
  })

  it('the article writer is still GPT-5.6 Terra, and the shared default is still Sonnet 4.5', () => {
    expect(WRITER_TEXT_MODEL).toBe('openai/gpt-5.6-terra')
    expect(DEFAULT_TEXT_MODEL).toBe('anthropic/claude-sonnet-4.5')
  })
})

describe('video planning (video.storyboard) on the wire', () => {
  it('sends GPT-6 Sol with effort:none, keeping its 4,096 cap and JSON mode', async () => {
    const { buildAgentStoryboard } = await import('@/lib/agent/video/build-storyboard')
    fetchMock.mockResolvedValue(okResponse(JSON.stringify({
      scenes: [{ title: 'Dawn', imagePrompt: 'A misty farm.', narration: 'It starts here.', durationSec: 6 }],
    })))

    await buildAgentStoryboard({
      prompt: 'A 30-second brand film about a new coffee blend',
      aspectRatio: '9:16',
      visualStyle: 'cinematic',
      contentLanguage: 'en',
      clientWorkspaceId: null,
      slopFilterClient: null,
    })

    const [body] = sentBodies()
    expect(body).toMatchObject({
      model: 'openai/gpt-6-sol',
      reasoning: { effort: 'none' },
      max_tokens: 4096,
      response_format: { type: 'json_object' },
    })
  })
})

describe('the red-line judge stays on Sonnet 4.5', () => {
  it('sends Sonnet 4.5 and no reasoning field', async () => {
    const { checkGuidelineCompliance } = await import('@/lib/content/red-line-check')
    const { extractStrictGuidelineRules } = await import('@/lib/content/writer-prompt-signals')
    fetchMock.mockResolvedValue(okResponse(JSON.stringify({ violations: [] })))

    await checkGuidelineCompliance({
      body: 'An article about AI.',
      rules: extractStrictGuidelineRules('- **Red lines (will not cross even for traffic):** Never take a side on corruption.'),
    })

    const [body] = sentBodies()
    expect(body.model).toBe('anthropic/claude-sonnet-4.5')
    expect(body).not.toHaveProperty('reasoning')
  })
})

describe('the writer branches of generateContentForRun (source)', () => {
  const PIPELINE = readFileSync(join(__dirname, '../../automation/pipeline.ts'), 'utf8')
  const region = (from: string, to: string) => {
    const start = PIPELINE.indexOf(from)
    expect(start, `pipeline.ts no longer contains ${from}`).toBeGreaterThan(-1)
    const end = PIPELINE.indexOf(to, start + from.length)
    expect(end, `pipeline.ts no longer contains ${to} after ${from}`).toBeGreaterThan(start)
    return PIPELINE.slice(start, end)
  }

  it('the audio branch — and only it — takes the audio writer setting', () => {
    const audio = region('} else if (audioPrompt && isAudioFormat) {', '} else if (')
    expect(audio).toContain("writerTag = 'writer.audio'")
    expect(audio).toContain('writerSettings = { ...AUDIO_WRITER_SETTINGS }')
    expect(PIPELINE.split('AUDIO_WRITER_SETTINGS }').length - 1).toBe(1)
  })

  it('the free-form article branch keeps GPT-5.6 Terra with thinking off', () => {
    const article = region('if (intent && isTextFormat) {', '} else if (')
    expect(article).toContain("writerTag = 'writer.article'")
    expect(article).toContain('writerSettings = { model: WRITER_TEXT_MODEL, reasoning: NO_REASONING }')
  })

  it('exactly those two branches name a model; the other writer branches keep the default', () => {
    expect(PIPELINE.match(/writerSettings = /g)).toHaveLength(2)
  })

  it('the one shared options object sends whatever the branch chose, and nothing when it chose none', () => {
    const options = region('const completionOptions = {', '}\n')
    expect(options).toContain('tag: writerTag,')
    expect(options).toContain('...(writerSettings ?? {}),')
  })
})
