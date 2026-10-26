/**
 * ENG-848 — carousel runs write their angles, storyboard and slide copy on GPT-6 Sol with reasoning
 * OFF; article runs (round 3) plan their angles and storyboard on GPT-6 Sol with reasoning OFF AND
 * the article-planning instruction appended to the end of the system prompt; every other format
 * keeps the model it had.
 *
 * Read on the WIRE: `callOpenRouter` is real and `fetch` is stubbed, so each assertion is about the
 * request body the gateway would receive — the only place a dropped `model` or `reasoning` key shows
 * (see `text-models-wiring.test.ts` for why a constant-level check is not enough). Only the Supabase
 * client is faked.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { generateAnglesForRun, generateStoryboardForRun, isArticleRun, isCarouselRun } from '@/lib/automation/pipeline'
import { DEFAULT_TEXT_MODEL } from '@/lib/ai/openrouter'
import {
  ARTICLE_PLANNING_INSTRUCTION,
  ARTICLE_PLANNING_SETTINGS,
  CAROUSEL_WRITER_SETTINGS,
  WRITER_TEXT_MODEL,
} from '@/lib/ai/text-models'
import { GENERATE_ANGLES, GENERATE_STORYBOARD } from '@/lib/ai/wizard-prompts'
import { WRITER_CONSTRAINT_COLUMNS } from '@/lib/clients/lens-writer-constraints'
import { readFormatIntent } from '@/lib/content/format-intent'

const RUN_ID = 'run-848-model'

type FormatSpec = { spec_name: string; format: string }
const CAROUSEL: FormatSpec = { spec_name: 'Carousel 5', format: 'Carousel' }
/** A `text` format whose spec is NOT one of the fixed Blog Post article specs, with no intent. */
const TEXT_SPEC: FormatSpec = { spec_name: 'Blog Post', format: 'text' }
const AUDIO: FormatSpec = { spec_name: 'Audio Short', format: 'audio' }
/** The shape of all six bake-off article runs: a free-form article on the "Custom Text" spec. */
const CUSTOM_TEXT: FormatSpec = { spec_name: 'Custom Text', format: 'text' }
const FREEFORM_ARTICLE = { format_intent: { modality: 'text', textKind: 'article', description: 'a 700-word news piece' } }
const BLOG_POST_LONG: FormatSpec = { spec_name: 'Blog Post Long', format: 'text' }

function fakeRun(spec: FormatSpec, metadata: Record<string, unknown> = {}) {
  return {
    id: RUN_ID,
    client_workspace_id: null,
    selected_angle_index: 0,
    metadata,
    brand_context_cache: '',
    news: {
      news_id: 'news-1',
      title: 'Central bank holds rates',
      search_keyword: 'rates',
      deep_research_article: 'The central bank held its policy rate at 3%.',
      sources: [{ url: 'https://example.com/story', title: 'Example story', source_name: 'Example' }],
      date: '2026-09-26T00:00:00Z',
    },
    lens_versions: {
      id: 'lv-1',
      version_number: 1,
      json_payload: {},
      lens_type: 'house',
      ...Object.fromEntries(WRITER_CONSTRAINT_COLUMNS.map((column) => [column, null])),
      lenses: { id: 'lens-1', name: 'House' },
    },
    format_specs: { id: 'fs-1', spec_details: {}, ...spec },
  }
}

function fakeClient(run: ReturnType<typeof fakeRun>) {
  const from = (table: string) => {
    const query: Record<string, unknown> = {}
    Object.assign(query, {
      select: () => query,
      eq: () => query,
      order: () => query,
      limit: () => query,
      single: async () =>
        table === 'runs'
          ? { data: run, error: null }
          : { data: { content: { angle_menu: [{ title: 'The hold' }] } }, error: null },
      insert: async () => ({ error: null }),
      update: () => ({ eq: async () => ({ error: null }) }),
    })
    return query
  }
  return { from, rpc: async () => ({ error: null }) } as never
}

function reply(content: string) {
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
/** The JSON body of every chat request, in order, as the gateway would receive it. */
function sentBodies(): Array<Record<string, unknown>> {
  return fetchMock.mock.calls
    .map((call) => JSON.parse(((call[1] as { body?: string } | undefined)?.body) ?? '{}') as Record<string, unknown>)
    .filter((body) => Array.isArray(body.messages))
}

const ANGLES = JSON.stringify({ angle_menu: [{ title: 'The hold' }] })
const STORYBOARD = JSON.stringify({ narrative_framework: 'Hook, then the hold, then why.' })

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

describe('the carousel writer setting', () => {
  it('is GPT-6 Sol with reasoning off — the bake-off arm Andre approved', () => {
    expect(CAROUSEL_WRITER_SETTINGS).toEqual({ model: 'openai/gpt-6-sol', reasoning: { effort: 'none' } })
  })
})

describe('angles (writer.angles)', () => {
  it('a carousel run sends GPT-6 Sol, reasoning off, at the production cap', async () => {
    fetchMock.mockResolvedValue(reply(ANGLES))
    await generateAnglesForRun(RUN_ID, fakeClient(fakeRun(CAROUSEL)))
    const [body] = sentBodies()
    expect(body).toMatchObject({ model: 'openai/gpt-6-sol', reasoning: { effort: 'none' }, max_tokens: 4096 })
  })

  it('its in-step JSON retry goes to the same model', async () => {
    fetchMock.mockResolvedValueOnce(reply('{{{ nope')).mockResolvedValueOnce(reply(ANGLES))
    await generateAnglesForRun(RUN_ID, fakeClient(fakeRun(CAROUSEL)))
    const bodies = sentBodies()
    expect(bodies).toHaveLength(2)
    for (const body of bodies) expect(body).toMatchObject({ model: 'openai/gpt-6-sol', reasoning: { effort: 'none' } })
  })

  it('a free-form carousel (modality) moves too', async () => {
    fetchMock.mockResolvedValue(reply(ANGLES))
    await generateAnglesForRun(RUN_ID, fakeClient(fakeRun(TEXT_SPEC, { format_intent: { modality: 'carousel', description: 'a piece' } })))
    expect(sentBodies()[0]).toMatchObject({ model: 'openai/gpt-6-sol', reasoning: { effort: 'none' } })
  })

  it.each([
    ['a text run on a non-article spec', fakeRun(TEXT_SPEC)],
    ['a free-form text piece on a carousel spec (the modality wins)', fakeRun(CAROUSEL, { format_intent: { modality: 'text', description: 'a piece' } })],
    ['a Graphic', fakeRun({ spec_name: 'Graphic', format: 'Carousel' }, { format_intent: { modality: 'image', description: 'a piece' } })],
    // ENG-848 round 2 moved the audio SCRIPT only; an audio run still plans on the default.
    ['an audio run', fakeRun(AUDIO)],
  ])('%s keeps the default model and sends no reasoning field', async (_label, run) => {
    fetchMock.mockResolvedValue(reply(ANGLES))
    await generateAnglesForRun(RUN_ID, fakeClient(run))
    const [body] = sentBodies()
    expect(body.model).toBe(DEFAULT_TEXT_MODEL)
    expect(body).not.toHaveProperty('reasoning')
  })
})

describe('storyboard (writer.storyboard)', () => {
  it('a carousel run sends GPT-6 Sol, reasoning off, at the production cap', async () => {
    fetchMock.mockResolvedValue(reply(STORYBOARD))
    await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun(CAROUSEL)))
    const [body] = sentBodies()
    expect(body).toMatchObject({ model: 'openai/gpt-6-sol', reasoning: { effort: 'none' }, max_tokens: 6144 })
  })

  it('its in-step Sources retry goes to the same model', async () => {
    const withSources = JSON.stringify({ narrative_framework: 'Hook.', quality_checks: 'Sources: Reuters' })
    fetchMock.mockResolvedValueOnce(reply(withSources)).mockResolvedValueOnce(reply(STORYBOARD))
    await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun(CAROUSEL)))
    const bodies = sentBodies()
    expect(bodies).toHaveLength(2)
    for (const body of bodies) expect(body).toMatchObject({ model: 'openai/gpt-6-sol', reasoning: { effort: 'none' } })
  })

  it.each([
    ['a text run on a non-article spec', fakeRun(TEXT_SPEC)],
    ['an audio run', fakeRun(AUDIO)],
  ])('%s keeps the default model and sends no reasoning field', async (_label, run) => {
    fetchMock.mockResolvedValue(reply(STORYBOARD))
    await generateStoryboardForRun(RUN_ID, fakeClient(run))
    const [body] = sentBodies()
    expect(body.model).toBe(DEFAULT_TEXT_MODEL)
    expect(body).not.toHaveProperty('reasoning')
  })

  it('a Graphic\'s picture brief stays on the writer model it already had', async () => {
    fetchMock.mockResolvedValue(reply(JSON.stringify({ graphic_structure: {} })))
    await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun({ spec_name: 'Graphic', format: 'Carousel' }, { format_intent: { modality: 'image', description: 'a piece' } })))
    const [body] = sentBodies()
    expect(body.model).toBe(WRITER_TEXT_MODEL)
    expect(body.model).not.toBe(CAROUSEL_WRITER_SETTINGS.model)
  })
})

/** The system message of a sent chat body. */
function systemOf(body: Record<string, unknown>): string {
  return (body.messages as Array<{ role: string; content: string }>)[0]!.content
}
/** The user message of a sent chat body. */
function userOf(body: Record<string, unknown>): string {
  return (body.messages as Array<{ role: string; content: string }>)[1]!.content
}

describe('the article planning setting (ENG-848 round 3)', () => {
  it('is GPT-6 Sol with reasoning off plus the tested instruction — the arm Andre approved', () => {
    expect(ARTICLE_PLANNING_SETTINGS).toEqual({
      model: 'openai/gpt-6-sol',
      reasoning: { effort: 'none' },
      systemAddendum: ARTICLE_PLANNING_INSTRUCTION,
    })
  })

  it('the instruction is the bake-off text, and nothing more', () => {
    expect(ARTICLE_PLANNING_INSTRUCTION.startsWith('EXTRA GUIDANCE FOR THIS PLAN (plan for a reader, not an auditor):\n- Hook:')).toBe(true)
    expect(ARTICLE_PLANNING_INSTRUCTION.endsWith('(what they assume or feel -> what they find out -> why it matters to them).')).toBe(true)
    expect(ARTICLE_PLANNING_INSTRUCTION.split('\n')).toHaveLength(7)
    // Andre declined a profanity rule; nothing beyond the tested text rides along.
    expect(ARTICLE_PLANNING_INSTRUCTION).not.toMatch(/profan|swear/i)
  })

  it('the article WRITER is not part of it — it stays on GPT-5.6 Terra', () => {
    expect(WRITER_TEXT_MODEL).toBe('openai/gpt-5.6-terra')
  })
})

describe.each([
  ['angles (writer.angles)', GENERATE_ANGLES, ANGLES, 4096, generateAnglesForRun],
  ['storyboard (writer.storyboard)', GENERATE_STORYBOARD, STORYBOARD, 6144, generateStoryboardForRun],
] as const)('%s', (_step, basePrompt, answer, cap, generate) => {
  it.each([
    ['a free-form article (the bake-off shape)', () => fakeRun(CUSTOM_TEXT, FREEFORM_ARTICLE)],
    ['a legacy Blog Post Long run', () => fakeRun(BLOG_POST_LONG)],
    ['a free-form article on a Blog Post spec', () => fakeRun(BLOG_POST_LONG, FREEFORM_ARTICLE)],
  ])('%s sends GPT-6 Sol, reasoning off, with the instruction at the END of the system prompt', async (_label, run) => {
    fetchMock.mockResolvedValue(reply(answer))
    await generate(RUN_ID, fakeClient(run()))
    const [body] = sentBodies()
    expect(body).toMatchObject({ model: 'openai/gpt-6-sol', reasoning: { effort: 'none' }, max_tokens: cap })
    expect(systemOf(body!)).toBe(`${basePrompt}\n\n${ARTICLE_PLANNING_INSTRUCTION}`)
    expect(userOf(body!)).not.toContain('EXTRA GUIDANCE FOR THIS PLAN')
  })

  it('an article\'s in-step JSON retry sends the same model, reasoning and instruction', async () => {
    fetchMock.mockResolvedValueOnce(reply('{{{ nope')).mockResolvedValueOnce(reply(answer))
    await generate(RUN_ID, fakeClient(fakeRun(CUSTOM_TEXT, FREEFORM_ARTICLE)))
    const bodies = sentBodies()
    expect(bodies).toHaveLength(2)
    for (const body of bodies) {
      expect(body).toMatchObject({ model: 'openai/gpt-6-sol', reasoning: { effort: 'none' } })
      expect(systemOf(body)).toBe(`${basePrompt}\n\n${ARTICLE_PLANNING_INSTRUCTION}`)
    }
    expect(userOf(bodies[1]!)).toContain('YOUR PREVIOUS REPLY COULD NOT BE USED')
  })

  it.each([
    ['a legacy audio run', () => fakeRun(AUDIO)],
    ['a free-form audio run on a Blog Post Long spec (the modality wins)', () => fakeRun(BLOG_POST_LONG, { format_intent: { modality: 'audio', description: 'a podcast' } })],
    ['a free-form video run', () => fakeRun({ spec_name: '30-60 second video', format: 'video' }, { format_intent: { modality: 'video', description: 'a reel' } })],
    ['a free-form text run that is not an article (a script)', () => fakeRun(CUSTOM_TEXT, { format_intent: { modality: 'text', textKind: 'non_article', description: 'a video script' } })],
    ['a free-form text run with no text kind', () => fakeRun(CUSTOM_TEXT, { format_intent: { modality: 'text', description: 'a piece' } })],
    ['a text run on a non-article spec', () => fakeRun(TEXT_SPEC)],
  ])('%s keeps Sonnet 4.5, sends no reasoning field, and gets NO instruction', async (_label, run) => {
    fetchMock.mockResolvedValue(reply(answer))
    await generate(RUN_ID, fakeClient(run()))
    const [body] = sentBodies()
    expect(body!.model).toBe(DEFAULT_TEXT_MODEL)
    expect(body).not.toHaveProperty('reasoning')
    expect(systemOf(body!)).toBe(basePrompt)
    expect(userOf(body!)).not.toContain('EXTRA GUIDANCE FOR THIS PLAN')
  })

  it('a carousel stays on the carousel writer and gets NO instruction (untested there)', async () => {
    fetchMock.mockResolvedValue(reply(answer))
    await generate(RUN_ID, fakeClient(fakeRun(CAROUSEL)))
    const [body] = sentBodies()
    expect(body).toMatchObject({ model: 'openai/gpt-6-sol', reasoning: { effort: 'none' } })
    expect(systemOf(body!)).toBe(basePrompt)
  })
})

describe('a Graphic picture brief is not article planning', () => {
  it('stays on the writer model with the plain storyboard prompt', async () => {
    fetchMock.mockResolvedValue(reply(JSON.stringify({ graphic_structure: {} })))
    await generateStoryboardForRun(RUN_ID, fakeClient(fakeRun({ spec_name: 'Graphic', format: 'Carousel' }, { format_intent: { modality: 'image', description: 'a piece' } })))
    const [body] = sentBodies()
    expect(body).toMatchObject({ model: WRITER_TEXT_MODEL, reasoning: { effort: 'none' } })
    expect(systemOf(body!)).toBe(GENERATE_STORYBOARD)
  })
})

describe('isArticleRun', () => {
  it.each([
    [{}, 'Blog Post Long', 'text', true],
    [{}, 'Blog Post Short', 'text', true],
    [{}, 'Blog Post', 'text', false],
    [{}, 'Newsletter', 'text', false],
    [{}, 'Blog Post Long', 'audio', false],
    [{}, 'Carousel 5', 'Carousel', false],
    [{ format_intent: { modality: 'text', textKind: 'article', description: 'a piece' } }, 'Custom Text', 'text', true],
    [{ format_intent: { modality: 'text', textKind: 'non_article', description: 'a piece' } }, 'Custom Text', 'text', false],
    [{ format_intent: { modality: 'text', description: 'a piece' } }, 'Custom Text', 'text', false],
    [{ format_intent: { modality: 'audio', description: 'a piece' } }, 'Blog Post Long', 'text', false],
    [{ format_intent: { modality: 'carousel', description: 'a piece' } }, 'Blog Post Long', 'text', false],
  ])('metadata %j on spec %s (%s) → %s', (metadata, specName, category, expected) => {
    expect(isArticleRun(readFormatIntent(metadata), specName, category)).toBe(expected)
  })

  it('is the same rule generateContentForRun uses for its article-only features', () => {
    const source = readFileSync(join(__dirname, '../pipeline.ts'), 'utf8')
    expect(source).toContain('const isArticleTextFormat = isArticleRun(intent, format.spec_name, format.format)')
  })
})

describe('slide copy (writer.carousel)', () => {
  // A source-text check, as `pipeline-writer-retry.test.ts` does for the same call: reaching it
  // behaviourally needs a run, a storyboard, a brand kit and a style contract in front of it.
  it('the carousel copy call carries the carousel writer settings and keeps its 8,192 cap', () => {
    const source = readFileSync(join(__dirname, '../pipeline.ts'), 'utf8')
    const at = source.indexOf('callOpenRouterWithFinishReason(GENERATE_NATIVE_CAROUSEL_SYSTEM')
    expect(at).toBeGreaterThan(-1)
    const region = source.slice(at, source.indexOf("'writer.carousel',", at))
    expect(region).toContain('...carouselWriterOptions(true)')
    expect(region).toContain('maxTokens: 8192')
  })

  it('the carousel copy prompt states the Sources rule its own gate enforces', () => {
    // ENG-848 — the gate judges the carousel payload; a prompt that never states the rule gets a
    // writer (GPT-6 Sol) that writes the list and loses the whole run.
    const source = readFileSync(join(__dirname, '../pipeline.ts'), 'utf8')
    const start = source.indexOf('Match the creator lens voice. Ground every claim in the article.')
    expect(start).toBeGreaterThan(-1)
    const tail = source.slice(start, source.indexOf('`.trim()', start))
    expect(tail).toContain('${NO_MODEL_SOURCES_BLOCK_RULE}')
    expect(source.indexOf("step: 'carousel-copy'")).toBeGreaterThan(start)
  })

  it('that branch is chosen by the same rule the angles and storyboard read', () => {
    const source = readFileSync(join(__dirname, '../pipeline.ts'), 'utf8')
    expect(source).toContain('const isCarouselFormat    = isCarouselRun(intent, format.spec_name)')
  })
})

describe('isCarouselRun', () => {
  it.each([
    [{}, 'Carousel 5', true],
    [{}, 'Carousel 10', true],
    [{}, 'Blog Post', false],
    [{}, 'Graphic', false],
    [{ format_intent: { modality: 'carousel', description: 'a piece' } }, 'Blog Post', true],
    [{ format_intent: { modality: 'image', description: 'a piece' } }, 'Carousel 5', false],
    [{ format_intent: { modality: 'text', description: 'a piece' } }, 'Carousel 5', false],
    [{ format_intent: { modality: 'video', description: 'a piece' } }, 'Carousel 5', false],
  ])('metadata %j on spec %s → %s', (metadata, specName, expected) => {
    expect(isCarouselRun(readFormatIntent(metadata), specName)).toBe(expected)
  })
})

describe('nothing else moved', () => {
  it('the carousel writer setting is read in pipeline.ts only — not research, chat, judges or copy-fit', () => {
    const root = join(__dirname, '../../..')
    const readers: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          if (name !== 'node_modules' && name !== '__tests__') walk(path)
        } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
          if (readFileSync(path, 'utf8').includes('CAROUSEL_WRITER_SETTINGS')) readers.push(relative(root, path))
        }
      }
    }
    walk(root)
    expect(readers.sort()).toEqual(['lib/ai/text-models.ts', 'lib/automation/pipeline.ts'])
  })

  it('the article planning setting and instruction are read in pipeline.ts only', () => {
    const root = join(__dirname, '../../..')
    const readers: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) {
          if (name !== 'node_modules' && name !== '__tests__') walk(path)
        } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
          if (/ARTICLE_PLANNING_(SETTINGS|INSTRUCTION)/.test(readFileSync(path, 'utf8'))) readers.push(relative(root, path))
        }
      }
    }
    walk(root)
    expect(readers.sort()).toEqual(['lib/ai/text-models.ts', 'lib/automation/pipeline.ts'])
  })

  it('research synthesis takes its OWN setting, not the carousel writer\'s (ENG-848 round 2)', () => {
    const source = readFileSync(join(__dirname, '../../ai/research-topic.ts'), 'utf8')
    const tagAt = source.indexOf("tag: 'research.synthesis'")
    // ENG-915 — the call is wrapped in `synthesize` (one site, also used by the narrated-sources retry).
    const callAt = source.lastIndexOf('callOpenRouter(', tagAt)
    expect(tagAt).toBeGreaterThan(-1)
    expect(callAt).toBeGreaterThan(-1)
    const call = source.slice(callAt, source.indexOf('})', tagAt))
    expect(call).toContain('...RESEARCH_SYNTHESIS_SETTINGS')
    expect(call).not.toMatch(/\bmodel\s*:/)
  })
})
