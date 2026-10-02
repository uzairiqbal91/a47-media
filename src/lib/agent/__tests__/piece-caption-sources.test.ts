/**
 * ENG-1003 — the chat can read the caption it just wrote and the sources the piece cites.
 *
 * Four wirings, not one (the ENG-548 lesson): both producers of the `generate_full_pipeline` result
 * and both output-contract layers — plus `list_content_feed`, because chat history carries only
 * text between turns. Each layer is tested with the real `{ success, data }` envelope.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', () => ({ assertToolEnabled: vi.fn(async () => {}) }))

import { executeAgentTool } from '../agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { createDefaultContentEffectCapabilities } from '@/lib/agent/effects/handlers/content'
import type { AgentEffectHandlerContext } from '@/lib/agent/effects/executor'
import { MAX_CITED_SET_SIZE } from '@/lib/content/source-budget'
import { getAgentToolRegistration } from '@/lib/agent/tool-registry'
import {
  FEED_CAPTION_SOURCES_BUDGET_BYTES,
  feedCaptionSourcesBudget,
  PIECE_CAPTION_MAX_CHARS,
  PIECE_SOURCE_URL_MAX_CHARS,
  pieceCaptionSourcesFields,
} from '../piece-caption-sources'
import { TOOL_OUTPUT_SCHEMAS, TOOL_SAFE_OUTPUT_CONTRACTS } from '../tool-output-contracts'

const CAPTION = 'Port fees rise 12% from Monday.\n\nSources: https://www.reuters.com/a and https://dawn.com/b'
const STORED_SOURCES = [
  { url: 'https://www.reuters.com/a', title: 'Port fees rise', source_name: 'Reuters', excerpt: 'x', reader: 'apify' },
  { url: 'https://dawn.com/b', title: 'Karachi port' },
]
const EXPECTED_SOURCES = [
  { name: 'Reuters', url: 'https://www.reuters.com/a' },
  { name: 'dawn.com', url: 'https://dawn.com/b' },
]

describe('pieceCaptionSourcesFields', () => {
  it('reads the saved caption off carousel_copy and names each stored source', () => {
    expect(pieceCaptionSourcesFields({ carouselCopy: { caption: CAPTION, slides: [] }, sources: STORED_SOURCES }))
      .toEqual({ caption: CAPTION, sources: EXPECTED_SOURCES })
  })

  it('takes a caption already projected out of carousel_copy', () => {
    expect(pieceCaptionSourcesFields({ caption: CAPTION, sources: [] })).toEqual({ caption: CAPTION, sources: [] })
  })

  it('a written piece has no caption, and "no sources" is said, not left out', () => {
    expect(pieceCaptionSourcesFields({ carouselCopy: null, sources: null })).toEqual({ sources: [] })
    expect(pieceCaptionSourcesFields({ caption: null, carouselCopy: { caption: '   ' }, sources: [] })).toEqual({ sources: [] })
  })

  it('clips an over-long caption and says so', () => {
    const long = 'a'.repeat(PIECE_CAPTION_MAX_CHARS + 50)
    const fields = pieceCaptionSourcesFields({ caption: long, sources: [] })
    expect(fields.caption).toHaveLength(PIECE_CAPTION_MAX_CHARS)
    expect(fields.captionTruncated).toBe(true)
  })

  it('never cuts an emoji in half at the clip (jsonb refuses a lone surrogate)', () => {
    const caption = `${'a'.repeat(PIECE_CAPTION_MAX_CHARS - 1)}😀tail`
    const fields = pieceCaptionSourcesFields({ caption, sources: [] })
    expect(fields.captionTruncated).toBe(true)
    expect(fields.caption).toBe('a'.repeat(PIECE_CAPTION_MAX_CHARS - 1))
  })

  it('a feed listing stops carrying the fields once its byte budget is spent', () => {
    const budget = feedCaptionSourcesBudget()
    const big = pieceCaptionSourcesFields({ caption: '\u0645'.repeat(PIECE_CAPTION_MAX_CHARS), sources: STORED_SOURCES })
    const out = Array.from({ length: 10 }, () => budget(big))
    const kept = out.filter((row) => 'sources' in row).length
    expect(kept).toBeGreaterThan(0)
    expect(kept).toBeLessThan(10)
    expect(kept * new TextEncoder().encode(JSON.stringify(big)).length).toBeLessThanOrEqual(FEED_CAPTION_SOURCES_BUDGET_BYTES)
  })

  it('leaves out a URL too long to carry rather than cutting it into a wrong link', () => {
    const longUrl = `https://example.com/${'p'.repeat(PIECE_SOURCE_URL_MAX_CHARS)}`
    expect(pieceCaptionSourcesFields({ sources: [{ url: longUrl }, STORED_SOURCES[1]] }).sources)
      .toEqual([EXPECTED_SOURCES[1]])
  })

  it('never carries more sources than the contract admits', () => {
    const many = Array.from({ length: MAX_CITED_SET_SIZE + 5 }, (_, i) => ({ url: `https://s${i}.com/x` }))
    expect(pieceCaptionSourcesFields({ sources: many }).sources).toHaveLength(MAX_CITED_SET_SIZE)
  })
})

/** Both layers, the real envelope, all three passes. Returns what the model would read. */
function throughBothLayers(tool: 'generate_full_pipeline' | 'list_content_feed', envelope: unknown) {
  const layer1 = TOOL_OUTPUT_SCHEMAS[tool].parse(envelope)
  const contract = TOOL_SAFE_OUTPUT_CONTRACTS[tool]
  const projected = contract.projectionSchema.parse(layer1)
  const strict = contract.safeOutputSchema.safeParse(projected)
  expect(strict.success, JSON.stringify((strict as { error?: unknown }).error)).toBe(true)
  return (strict as { data: { data: Record<string, unknown> } }).data.data
}

describe('the durable finalize (what live chat runs) emits the fields and they reach the model', () => {
  it('finalize → TOOL_OUTPUT_SCHEMAS → projection → strict keeps caption and sources', async () => {
    const row = {
      content: {},
      carousel_copy: { caption: CAPTION, slides: [{ headline: 'x' }] },
      review_status: 'draft',
      hero_image: null,
      content_class: 'factual',
      sources: STORED_SOURCES,
      runs: { status: 'completed', news: { title: 'Port fees rise' }, format_specs: { spec_name: 'Carousel 5' } },
    }
    const builder: Record<string, unknown> = {
      eq: () => builder,
      single: async () => ({ data: row, error: null }),
      then: async (resolve: (value: { data: null, error: null }) => unknown) => resolve({ data: null, error: null }),
    }
    const client = {
      from: (table: string) => {
        if (table !== 'content_outputs') throw new Error(`unexpected table ${table}`)
        return { select: () => builder, update: () => builder }
      },
    }
    const finalized = await createDefaultContentEffectCapabilities().finalize({
      runId: '30000000-0000-4000-8000-000000000003',
      contentOutputId: '40000000-0000-4000-8000-000000000004',
      client: client as never,
      context: { actorUserId: '60000000-0000-4000-8000-000000000006' } as unknown as AgentEffectHandlerContext,
    })
    const data = throughBothLayers('generate_full_pipeline', finalized.result)
    expect(data.caption).toBe(CAPTION)
    expect(data.sources).toEqual(EXPECTED_SOURCES)
  })

  it('a clipped caption keeps its marker through both layers', () => {
    const data = throughBothLayers('generate_full_pipeline', {
      success: true,
      data: {
        runId: 'r1', format: 'Carousel 5', reviewStatus: 'pending_review', article: 'A', gatedForApproval: false,
        ...pieceCaptionSourcesFields({ caption: 'b'.repeat(PIECE_CAPTION_MAX_CHARS + 1), sources: [] }),
      },
    })
    expect(data.captionTruncated).toBe(true)
    expect(String(data.caption)).toHaveLength(PIECE_CAPTION_MAX_CHARS)
  })
})

describe('both producers emit it', () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), 'utf8')

  it('every file that produces the generate_full_pipeline result emits it (keyed to a sibling field)', () => {
    const producers = ['src/lib/agent/agent-tools.ts', 'src/lib/agent/effects/handlers/content.ts']
      .filter((rel) => read(rel).includes('ownCopyResultFields('))
    expect(producers).toHaveLength(2)
    for (const rel of producers) {
      expect(read(rel), `${rel} produces the tool result and must emit the caption and sources`)
        .toContain('pieceCaptionSourcesFields(')
    }
  })

  it('the inline executor reads the stored row, not the in-memory draft', () => {
    expect(read('src/lib/agent/agent-tools.ts')).toContain("sources, caption:carousel_copy->>caption")
  })
})

describe('the model is told, with the number', () => {
  it('both tool descriptions name the fields and state the caption cap', () => {
    for (const tool of ['generate_full_pipeline', 'list_content_feed'] as const) {
      const description = getAgentToolRegistration(tool)!.description
      expect(description).toContain('caption')
      expect(description).toContain('sources')
      expect(description).toContain(String(PIECE_CAPTION_MAX_CHARS))
    }
  })

  it('the system prompt points at both fields', () => {
    const prompt = readFileSync(join(process.cwd(), 'src/lib/agent/workspace-context.ts'), 'utf8')
    expect(prompt).toContain("A PIECE'S CAPTION AND SOURCES")
    expect(prompt).toContain('never say you cannot see the caption')
  })
})

describe('list_content_feed carries them, so a later message can read a piece made earlier', () => {
  beforeEach(() => vi.clearAllMocks())

  it('each row carries the caption and stored sources through both layers', async () => {
    const selects: string[] = []
    const rows = [{
      id: 'co-1',
      review_status: 'pending_review',
      created_at: '2026-10-03T00:00:00Z',
      caption: CAPTION,
      sources: STORED_SOURCES,
      runs: { publisher_id: null, conversation_id: 'conv-1', format_specs: { spec_name: 'Carousel 5' }, news: { title: 'Port fees rise', summary: 's' } },
    }, {
      id: 'co-2',
      review_status: 'pending_review',
      created_at: '2026-10-02T00:00:00Z',
      caption: null,
      sources: [],
      runs: { publisher_id: null, conversation_id: 'conv-9', format_specs: { spec_name: 'Custom Text' }, news: { title: 'Essay', summary: 's' } },
    }]
    const query: Record<string, unknown> = {}
    for (const m of ['eq', 'in', 'not', 'order', 'limit']) query[m] = () => query
    query.select = (columns: string) => { selects.push(columns); return query }
    query.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve)
    const client = { from: () => query }
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true, client: client as never, actorUserId: 'u1', workspaceId: 'ws-1', via: 'staff',
    } as never)

    const res = await executeAgentTool('list_content_feed', {}, 'ws-1', 'u1', client as never, 'conv-1')
    expect(selects[0]).toContain('caption:carousel_copy->>caption')
    expect(selects[0]).toContain('sources')
    const data = throughBothLayers('list_content_feed', res)
    const items = data.items as Array<Record<string, unknown>>
    expect(items[0]).toMatchObject({ id: 'co-1', fromThisConversation: true, caption: CAPTION, sources: EXPECTED_SOURCES })
    expect(items[1]).toMatchObject({ id: 'co-2', sources: [] })
    expect(items[1]).not.toHaveProperty('caption')
  })
})
