/**
 * ENG-1547 — the operator named a style set this brand does not have. The piece used another set,
 * and the chat must say so. `prepareRun` worked it out, but nothing read it: both producers of the
 * `generate_full_pipeline` result and both output-contract layers have to carry it.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { createDefaultContentEffectCapabilities } from '@/lib/agent/effects/handlers/content'
import type { AgentEffectHandlerContext } from '@/lib/agent/effects/executor'
import { TOOL_OUTPUT_SCHEMAS, TOOL_SAFE_OUTPUT_CONTRACTS } from '../tool-output-contracts'

const NOTICE = 'No set called "Blue Wave"; used the default, Night Edition.'

function throughBothLayers(envelope: unknown) {
  const layer1 = TOOL_OUTPUT_SCHEMAS.generate_full_pipeline.parse(envelope)
  const contract = TOOL_SAFE_OUTPUT_CONTRACTS.generate_full_pipeline
  const projected = contract.projectionSchema.parse(layer1)
  const strict = contract.safeOutputSchema.safeParse(projected)
  expect(strict.success, JSON.stringify((strict as { error?: unknown }).error)).toBe(true)
  return (strict as { data: { data: Record<string, unknown> } }).data.data
}

function finalizeWith(styleSet: string | undefined) {
  const row = {
    content: {},
    carousel_copy: { slides: [{ headline: 'x' }] },
    review_status: 'draft',
    hero_image: null,
    content_class: 'factual',
    sources: [],
    runs: {
      status: 'completed',
      metadata: { style_choice: { setId: 's1', name: 'Night Edition', reason: NOTICE, source: 'default' } },
      news: { title: 'Port fees rise' },
      format_specs: { spec_name: 'Carousel 5' },
    },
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
  return createDefaultContentEffectCapabilities().finalize({
    runId: '30000000-0000-4000-8000-000000000003',
    contentOutputId: '40000000-0000-4000-8000-000000000004',
    client: client as never,
    context: {
      actorUserId: '60000000-0000-4000-8000-000000000006',
      command: { args: styleSet ? { style_set: styleSet } : {} },
    } as unknown as AgentEffectHandlerContext,
  })
}

describe('a named style set that is not on this brand', () => {
  it('the durable finalize (live chat) says so, and the field survives both contract layers', async () => {
    const finalized = await finalizeWith('Blue Wave')
    expect(throughBothLayers(finalized.result).styleSetNotice).toBe(NOTICE)
  })

  it('says nothing when the named set was used, or none was named', async () => {
    expect(throughBothLayers((await finalizeWith('Night Edition')).result).styleSetNotice).toBeUndefined()
    expect(throughBothLayers((await finalizeWith(undefined)).result).styleSetNotice).toBeUndefined()
  })

  it('the inline executor emits it too', () => {
    const source = readFileSync(join(process.cwd(), 'src/lib/agent/agent-tools.ts'), 'utf8')
    expect(source).toContain('prepResult.styleSetNotice ? { styleSetNotice: prepResult.styleSetNotice }')
  })
})
