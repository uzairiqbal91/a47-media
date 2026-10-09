// @vitest-environment node
/**
 * ENG-1174 — a reel style is learned from what REPEATS across examples (a per-field vote), never from
 * one example's quirks; a reply missing its core is not a read; two reads are the minimum; the
 * built-in templates are recipes too; and a learned style paints its own box.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: async () => ({ recorded: true }) }))
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), probeMedia: async () => ({ durationSeconds: 20, width: 1080, height: 1920, hasAudio: true }) }))
vi.mock('@/lib/agent/prepare-video', () => ({ isHdrVideo: async () => false, prepareVideoForAnalysis: async () => ({ bytes: Buffer.from('v') }) }))
vi.mock('node:fs/promises', async (orig) => ({ ...(await orig<typeof import('node:fs/promises')>()), readFile: async () => Buffer.from('mp4') }))

import { BUILT_IN_RECIPES, describeRecipe, plannerPrefsFor, plannerTemplateFor, reelStyleRecipeSchema, type ReelStyleRecipe } from '../reel-style-recipe'
import { STYLE_READ_SYSTEM, learnReelStyle, mergeStyleReads, readStyleReply } from '../reel-style-learn'
import { stripStyleForRecipe, styledHeadline } from '../render-brand-reel-overlay'

const roundedRed = (overrides: Record<string, unknown> = {}): ReelStyleRecipe => reelStyleRecipeSchema.parse({
  layout: 'full',
  headline: { show: true, position: 'top', timing: 'first_seconds', seconds: 3, box: { shape: 'rounded', fill: 'accent', opacity: 0.95, bar: 'none' }, text: { colour: 'white', case: 'upper' } },
  logo: { show: true, corner: 'top_right' },
  endCard: { show: false, seconds: 2 },
  pacing: { maxSeconds: 30 },
  seenOnScreenSourceTag: false,
  ...overrides,
})

describe('the recipe', () => {
  it('the three built-ins are valid recipes, laid out by their own template', () => {
    for (const [template, recipe] of Object.entries(BUILT_IN_RECIPES)) {
      expect(reelStyleRecipeSchema.safeParse(recipe).success).toBe(true)
      expect(plannerTemplateFor(recipe)).toBe(template)
    }
  })

  it('preferences and a plain sentence a person can check', () => {
    expect(plannerPrefsFor(roundedRed())).toEqual({ headline: 'upper', logo: 'top_right' })
    expect(describeRecipe(roundedRed())).toBe('Full-screen video, an UPPERCASE headline in a rounded accent-colour box at the top for the first 3 seconds, the logo top right.')
  })

  it('the prompt shows the vocabulary the schema reads, and says to ignore the footage', () => {
    expect(STYLE_READ_SYSTEM).toContain(JSON.stringify(BUILT_IN_RECIPES.headline_top))
    expect(STYLE_READ_SYSTEM).toMatch(/IGNORE the footage/)
  })
})

describe('keeping only what repeats', () => {
  it('ENG-1180 — subtitles only when most examples show the brand adding them; their look by majority', () => {
    const sub = (style: 'lines' | 'word_highlight', box: 'box' | 'none' = 'none') => roundedRed({ subtitles: { show: true, style, box, highlight: 'accent', case: 'upper' } })
    expect(mergeStyleReads([sub('word_highlight'), sub('word_highlight', 'box'), roundedRed()]).subtitles).toEqual({ show: true, style: 'word_highlight', box: 'none', highlight: 'accent', case: 'upper' })
    expect(mergeStyleReads([sub('lines'), roundedRed(), roundedRed()]).subtitles.show).toBe(false)
    expect(STYLE_READ_SYSTEM).toMatch(/subtitles\.show/)
  })

  it('a field most examples share is kept; a lone quirk is not', () => {
    const merged = mergeStyleReads([roundedRed(), roundedRed(), roundedRed({ layout: 'framed' })])
    expect(merged.layout).toBe('full')
    expect(merged.headline.box.shape).toBe('rounded')
    expect(merged.headline.timing).toBe('first_seconds')
    expect(merged.headline.seconds).toBe(3)
  })

  it('no majority falls back to the built-in default', () => {
    // A 2–2 tie, and one against one, are not "repeats": the default stays (review of ENG-1174).
    const tied = mergeStyleReads([roundedRed({ layout: 'framed' }), roundedRed({ layout: 'boxed' }), roundedRed({ layout: 'framed' }), roundedRed({ layout: 'boxed' })])
    expect(tied.layout).toBe(BUILT_IN_RECIPES.headline_top.layout)
    expect(mergeStyleReads([roundedRed({ layout: 'framed' }), roundedRed({ layout: 'boxed' })]).layout).toBe(BUILT_IN_RECIPES.headline_top.layout)
    expect(mergeStyleReads([roundedRed({ layout: 'boxed' }), roundedRed({ layout: 'boxed' }), roundedRed({ layout: 'full' })]).layout).toBe('boxed')
    // Staging, 9 Oct: three examples, three headline positions — no agreement means "wherever it's clear".
    const at = (position: string) => roundedRed({ headline: { ...roundedRed().headline, position } })
    expect(mergeStyleReads([at('bottom'), at('auto'), at('top')]).headline.position).toBe('auto')
    expect(mergeStyleReads([at('bottom'), at('bottom'), at('top')]).headline.position).toBe('bottom')
    const split = mergeStyleReads([roundedRed({ layout: 'framed' }), roundedRed({ layout: 'boxed' }), roundedRed({ layout: 'full' })])
    expect(split.layout).toBe(BUILT_IN_RECIPES.headline_top.layout)
  })

  it('the look of a headline is read only from examples that HAVE one', () => {
    const none = roundedRed({ headline: { show: false } })
    const merged = mergeStyleReads([roundedRed(), roundedRed(), none, roundedRed()])
    expect(merged.headline.show).toBe(true)
    expect(merged.headline.box.fill).toBe('accent')
  })

  it('a reply missing its core (or off the vocabulary) is not a read', () => {
    expect(readStyleReply({ pacing: { maxSeconds: 30 } })).toBeNull()
    expect(readStyleReply({ layout: 'x', headline: {} })).toBeNull()
    expect(readStyleReply({ layout: 'full', headline: { show: true, box: { shape: 'blob', fill: 'accent' } } })).toBeNull()
    // Review round 2: "no headline" and "bare text" are real answers, not junk.
    expect(readStyleReply({ layout: 'full', headline: { show: false } })).toMatchObject({ headline: { show: false } })
    expect(readStyleReply({ layout: 'full', headline: { show: true, box: { shape: 'none', fill: 'none' } } })).toMatchObject({ headline: { box: { shape: 'none' } } })
    expect(readStyleReply('nope')).toBeNull()
    expect(readStyleReply(roundedRed())).toMatchObject({ layout: 'full' })
  })
})

describe('learnReelStyle', () => {
  function service(examples: unknown[]) {
    const updates: Array<Record<string, unknown>> = []
    const svc = {
      updates,
      from: () => {
        const chain: Record<string, unknown> = {
          select: () => chain, eq: () => chain,
          maybeSingle: async () => ({ data: { id: 'style-1', client_workspace_id: 'ws-1', examples, status: 'learning' }, error: null }),
          update: (patch: Record<string, unknown>) => { updates.push(patch); return { eq: async () => ({ error: null }) } },
        }
        return chain
      },
    }
    return svc
  }
  const reply = (recipe: unknown) => ({ content: JSON.stringify(recipe), finishReason: 'stop', requestId: 'gen-s', costUsd: 0.004 })
  const acquire = vi.fn(async () => ({ ok: true, path: '/tmp/x.mp4', bytes: 1000, runId: 'run-1', costUsd: 0.003 }))

  it('reads each example once and keeps what repeats; the style is ready to confirm', async () => {
    const svc = service([{ kind: 'link', url: 'https://www.instagram.com/reel/a/' }, { kind: 'link', url: 'https://www.instagram.com/reel/b/' }, { kind: 'link', url: 'https://x.com/acct/status/1111111111111111111' }])
    const callModel = vi.fn(async () => reply(roundedRed()))
    expect(await learnReelStyle(svc as never, 'style-1', 'owner-1', { acquire: acquire as never, callModel: callModel as never })).toBe('ready')
    expect(callModel).toHaveBeenCalledTimes(3)
    const ready = svc.updates.at(-1)!
    expect(ready).toMatchObject({ status: 'ready', recipe: expect.objectContaining({ layout: 'full' }), description: expect.stringMatching(/rounded accent-colour box/) })
    // Every paid call named: two Apify downloads (X is free) and three reads.
    expect((ready.cost_refs as Array<{ provider: string }>).map((r) => r.provider).sort()).toEqual(['apify', 'apify', 'openrouter', 'openrouter', 'openrouter'])
  })

  it('fewer than two readable examples: failed, with what to do', async () => {
    const svc = service([{ kind: 'link', url: 'https://www.instagram.com/reel/a/' }, { kind: 'link', url: 'https://www.instagram.com/reel/b/' }])
    const callModel = vi.fn().mockResolvedValueOnce(reply(roundedRed())).mockResolvedValueOnce(reply({ nothing: true }))
    expect(await learnReelStyle(svc as never, 'style-1', 'owner-1', { acquire: acquire as never, callModel: callModel as never })).toBe('failed')
    expect(svc.updates.at(-1)).toMatchObject({ status: 'failed', error: expect.stringMatching(/Only 1 of 2 examples could be read/) })
  })
})

describe('a learned style paints its own box', () => {
  const colors = { groundHex: '#101820', accentHex: '#e4572e', inkHex: '#ffffff' }
  const layout = { mode: 'full', headline: { box: { x: 0, y: 0, width: 10, height: 10 } } } as never

  it('in the brand\'s colours, rounded, with its text colour and case', () => {
    expect(stripStyleForRecipe(roundedRed(), layout, colors)).toEqual({ fill: '#e4572e', opacity: 0.95, bar: null, radius: 28, ink: '#ffffff' })
    expect(styledHeadline('Rain hits Dubai', roundedRed())).toBe('RAIN HITS DUBAI')
    expect(styledHeadline('Rain hits Dubai', null)).toBe('Rain hits Dubai')
  })

  it('review: a faint box is always dark, so its text reads over a bright picture', () => {
    const faintWhite = roundedRed({ headline: { show: true, position: 'top', timing: 'whole', seconds: 4, box: { shape: 'square', fill: 'white', opacity: 0.4, bar: 'none' }, text: { colour: 'auto', case: 'as_written' } } })
    expect(stripStyleForRecipe(faintWhite, layout, colors).fill).toBe('#111111')
  })

  it('over the clip\'s own caption the box is solid, whatever the style', () => {
    const covering = { mode: 'full', headline: { box: { x: 0, y: 0, width: 10, height: 10 }, coversClipText: true } } as never
    expect(stripStyleForRecipe(roundedRed(), covering, colors).opacity).toBe(1)
  })
})
