import { describe, expect, it, vi } from 'vitest'

import type { AdReview } from '../../../src/lib/ads/ad-review'
import { AD_CHECK_VERSION } from '../../../src/lib/ads/ad-review-checks'
import {
  adTestVideoRow,
  assertProductionTestWorkspace,
  brandCategoryOf,
  costGenerationId,
  generationCostFromLedger,
  parsePlanJson,
  productionConfirmationAllowed,
  productionConfirmed,
  saveTestVideo,
  totalCostUsd,
  type SaveTestVideoDeps,
  type SaveTestVideoInput,
} from '../test-video-row'

const VIDEO = '6c377997-7050-4328-baad-a1d524f9108b'
const WORKSPACE = 'ea25dc87-3ee6-4065-953f-703529ebd65e'
const SOURCE_AD = '11111111-1111-4111-8111-111111111111'

const input: SaveTestVideoInput = {
  videoGenerationId: VIDEO,
  workspaceId: WORKSPACE,
  brandCategory: 'coffee',
  sourceAdItemId: SOURCE_AD,
  template: ' Reveal ',
  hook: ' The bag opens on a cold brew pour ',
}

const pass = { pass: true, reason: 'ok' }
const review = (costUsd: number | null): AdReview => ({
  v: AD_CHECK_VERSION,
  promptHash: 'test',
  checks: { brand: pass, hook: pass, offer: pass, cta: pass, length: pass, captions: pass, payoff: pass, audio: pass, visual: pass, caption_match: pass, product_match: pass, on_plan: pass, native: pass, proof: pass, claims: pass },
  overall: 'pass',
  reason: 'All checks pass.',
  durationSeconds: 14.2,
  platform: 'tiktok',
  costUsd,
  model: 'google/gemini',
  attempts: 1,
  hasAudio: null,
})

function deps(overrides: Partial<SaveTestVideoDeps> = {}): SaveTestVideoDeps {
  return {
    findSaved: vi.fn(async () => null),
    generationCostUsd: vi.fn(async () => 3.74),
    runCheck: vi.fn(async () => review(0.006)),
    insert: vi.fn(async () => ({ id: 'row-1', inserted: true })),
    updateCheck: vi.fn(async () => true),
    ...overrides,
  }
}

describe('totalCostUsd', () => {
  it('adds the generation and the check', () => {
    expect(totalCostUsd({ generationUsd: 3.74, checkUsd: 0.006 })).toBe(3.746)
  })

  it('adds the captions step when there was one', () => {
    expect(totalCostUsd({ generationUsd: 3.74, checkUsd: 0.006, captionUsd: 0.01 })).toBe(3.756)
  })

  it('is null, never 0, when any part is unknown', () => {
    expect(totalCostUsd({ generationUsd: null, checkUsd: 0.006 })).toBeNull()
    expect(totalCostUsd({ generationUsd: 3.74, checkUsd: null })).toBeNull()
    expect(totalCostUsd({ generationUsd: 3.74, checkUsd: 0.006, captionUsd: null })).toBeNull()
  })
})

describe('adTestVideoRow', () => {
  it('maps the input to the ad_test_videos columns', () => {
    const check = review(0.006)
    expect(adTestVideoRow(input, check, 3.746)).toEqual({
      video_generation_id: VIDEO,
      client_workspace_id: WORKSPACE,
      brand_category: 'coffee',
      source_ad_item_id: SOURCE_AD,
      template: 'Reveal',
      hook: 'The bag opens on a cold brew pour',
      ai_check: check,
      cost_usd: 3.746,
      plan: null,
    })
  })

  it('saves the --plan object with the row', () => {
    const plan = { brief: { shots: [] }, prompts: { plan: 'p', enhanced: 'e' } }
    expect(adTestVideoRow({ ...input, plan }, null, null).plan).toEqual(plan)
  })

  it('refuses an empty or over-long hook, as the table does', () => {
    expect(() => adTestVideoRow({ ...input, hook: '  ' }, null, null)).toThrow(/hook/)
    expect(() => adTestVideoRow({ ...input, hook: 'x'.repeat(501) }, null, null)).toThrow(/hook/)
    expect(() => adTestVideoRow({ ...input, template: '' }, null, null)).toThrow(/template/)
  })
})

describe('saveTestVideo', () => {
  it('runs the check once and saves one row with the total cost', async () => {
    const d = deps()
    const result = await saveTestVideo(d, input)
    expect(d.runCheck).toHaveBeenCalledTimes(1)
    expect(d.insert).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ outcome: 'saved', id: 'row-1', row: { cost_usd: 3.746, template: 'Reveal' } })
  })

  it('does nothing for a video already saved with its check: no second row, no second paid check', async () => {
    const d = deps({ findSaved: vi.fn(async () => ({ id: 'row-1', ai_check: review(0.006), cost_usd: 3.746 })) })
    expect(await saveTestVideo(d, input)).toEqual({ outcome: 'already_saved', id: 'row-1' })
    expect(d.runCheck).not.toHaveBeenCalled()
    expect(d.generationCostUsd).not.toHaveBeenCalled()
    expect(d.insert).not.toHaveBeenCalled()
    expect(d.updateCheck).not.toHaveBeenCalled()
  })

  it('adds the check to a row saved before its check ran, without a second row', async () => {
    const d = deps({ findSaved: vi.fn(async () => ({ id: 'row-1', ai_check: null, cost_usd: null })) })
    const result = await saveTestVideo(d, input)
    expect(result.outcome).toBe('check_added')
    expect(d.insert).not.toHaveBeenCalled()
    expect(d.updateCheck).toHaveBeenCalledWith('row-1', { ai_check: review(0.006), cost_usd: 3.746 })
  })

  it('saves an unknown cost as null when the generation cost was never recorded', async () => {
    const d = deps({ generationCostUsd: vi.fn(async () => null) })
    const result = await saveTestVideo(d, input)
    expect(result.outcome === 'saved' && result.row.cost_usd).toBeNull()
  })

  it('reports a run that lost the race to another without saving twice', async () => {
    const d = deps({ insert: vi.fn(async () => ({ id: 'row-0', inserted: false })) })
    expect(await saveTestVideo(d, input)).toMatchObject({ outcome: 'race_lost', id: 'row-0' })
  })

  it('does not report check_added when the update changes no row', async () => {
    const d = deps({
      findSaved: vi.fn(async () => ({ id: 'row-1', ai_check: null, cost_usd: null })),
      updateCheck: vi.fn(async () => false),
    })
    expect(await saveTestVideo(d, input)).toEqual({ outcome: 'check_not_stored', id: 'row-1' })
    expect(d.runCheck).toHaveBeenCalledTimes(1)
  })

  it('still stores a paid check when the cost lookup throws', async () => {
    const d = deps({
      generationCostUsd: vi.fn(async () => { throw new Error('ledger down') }),
    })
    const result = await saveTestVideo(d, input)
    expect(result.outcome).toBe('saved')
    expect(result.outcome === 'saved' && result.row.cost_usd).toBeNull()
    expect(result.outcome === 'saved' && result.row.ai_check?.overall).toBe('pass')
  })
})

describe('generationCostFromLedger', () => {
  it('uses one recorded row', () => {
    expect(generationCostFromLedger([{ cost_usd: '3.74', basis: 'reported', provider: 'byteplus' }])).toBe(3.74)
  })

  it('counts the reported figure, not the estimate plus the reported figure', () => {
    expect(generationCostFromLedger([
      { cost_usd: 4, basis: 'rate_table', provider: 'byteplus', created_at: '2026-11-01T00:00:00Z' },
      { cost_usd: 3.74, basis: 'reported', provider: 'byteplus', created_at: '2026-11-01T00:01:00Z' },
    ])).toBe(3.74)
  })

  it('does not add a second provider for the same generation', () => {
    expect(generationCostFromLedger([
      { cost_usd: 4, basis: 'reported', provider: 'fal', created_at: '2026-11-01T00:00:00Z' },
      { cost_usd: 3.74, basis: 'reported', provider: 'byteplus', created_at: '2026-11-01T00:01:00Z' },
    ])).toBe(3.74)
  })

  it('is null when nothing was recorded or the figure is not a cost', () => {
    expect(generationCostFromLedger([])).toBeNull()
    expect(generationCostFromLedger([{ cost_usd: null, basis: 'reported', provider: 'byteplus' }])).toBeNull()
  })
})

describe('the cost of a captioned file', () => {
  const CLEAN = '11e15fae-4d96-4235-8736-0c8cd8270ec9'

  it('takes the generation cost from the parent clip when there is one', () => {
    expect(costGenerationId({ id: VIDEO, parent_video_id: CLEAN })).toBe(CLEAN)
    expect(costGenerationId({ id: VIDEO, parent_video_id: null })).toBe(VIDEO)
  })

  it('looks the cost up on the clean clip, not on the captioned file', async () => {
    const d = deps({ generationCostUsd: vi.fn(async (id: string) => (id === CLEAN ? 3.751 : null)) })
    const result = await saveTestVideo(d, { ...input, costVideoGenerationId: CLEAN, captionCostUsd: 0 })
    expect(d.generationCostUsd).toHaveBeenCalledWith(CLEAN)
    expect(result.outcome === 'saved' && result.row.cost_usd).toBe(3.757)
  })

  it('adds the plan when it fills in the check on an earlier row', async () => {
    const plan = { brief: {} }
    const d = deps({ findSaved: vi.fn(async () => ({ id: 'row-1', ai_check: null, cost_usd: null })) })
    await saveTestVideo(d, { ...input, plan })
    expect(d.updateCheck).toHaveBeenCalledWith('row-1', { ai_check: review(0.006), cost_usd: 3.746, plan })
  })
})

describe('parsePlanJson (--plan)', () => {
  it('reads one JSON object', () => {
    expect(parsePlanJson('{"brief":{"hook":"x"}}')).toEqual({ brief: { hook: 'x' } })
  })

  it('refuses bad JSON, an array, a bare value and an oversized file', () => {
    expect(() => parsePlanJson('{nope')).toThrow(/valid JSON/)
    expect(() => parsePlanJson('[]')).toThrow(/one JSON object/)
    expect(() => parsePlanJson('null')).toThrow(/one JSON object/)
    expect(() => parsePlanJson(JSON.stringify({ x: 'a'.repeat(300_000) }))).toThrow(/256 KB/)
  })
})

describe('ENG-1943 production save guards', () => {
  it('accepts only the categories the table allows', () => {
    expect(brandCategoryOf('skincare')).toBe('skincare')
    expect(brandCategoryOf(' Coffee ')).toBe('coffee')
    expect(() => brandCategoryOf('candles')).toThrow(/--category coffee \| sneakers \| skincare/)
    expect(() => brandCategoryOf(undefined)).toThrow(/--category/)
  })

  it('saves to a production workspace only when staff marked it test and staff own it', () => {
    expect(assertProductionTestWorkspace({ name: 'andre-trungphan (test)', isTest: true, staffOwned: true })).toBe('andre-trungphan (test)')
    // A name that merely says "test" is not enough: the stored flag decides.
    expect(() => assertProductionTestWorkspace({ name: 'My test brand', isTest: false, staffOwned: true })).toThrow(/not marked as a test workspace/)
    expect(() => assertProductionTestWorkspace({ name: 'Everflask', isTest: true, staffOwned: false })).toThrow(/not owned by staff/)
    expect(assertProductionTestWorkspace({ name: null, isTest: true, staffOwned: true })).toBe('unnamed workspace')
  })

  it('takes a typed answer only from a person at a terminal, never a pipe', () => {
    expect(productionConfirmationAllowed(true)).toBe(true)
    expect(productionConfirmationAllowed(false)).toBe(false)
    expect(productionConfirmationAllowed(undefined)).toBe(false)
  })

  it('writes to production only after the exact word', () => {
    expect(productionConfirmed('production')).toBe(true)
    expect(productionConfirmed(' production \n')).toBe(true)
    expect(productionConfirmed('yes')).toBe(false)
    expect(productionConfirmed('Production')).toBe(false)
    expect(productionConfirmed('')).toBe(false)
    expect(productionConfirmed(null)).toBe(false)
  })
})
