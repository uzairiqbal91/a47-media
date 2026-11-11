import { describe, expect, it } from 'vitest'
import {
  applyLines,
  approvalOf,
  currentLines,
  editedLines,
  latestRecipeReviewByAd,
  parseRecipeReviewForm,
  recipeLines,
  type RecipeReview,
} from '../ad-library-recipe-review'

const AD = '0f3c1a52-2b6e-4f1e-9a51-6f1f0c9b1d2a'
const recipe = {
  ourVersion: {
    hook: 'Meet my new pair.',
    problem: null,
    cta: 'Shop now',
    product: 'sneaker',
    script: [
      { startSec: 0, endSec: 2, line: 'Meet my new pair.' },
      { startSec: 2, endSec: 5, line: 'So light.' },
    ],
    onScreen: [{ startSec: 0, endSec: 2, text: 'New pair' }],
  },
}

const review = (over: Partial<RecipeReview> = {}): RecipeReview => ({
  id: 'r1',
  adItemId: AD,
  verdict: 'keep',
  comment: '',
  lines: null,
  recipeUpdatedAt: '2026-11-06T05:19:44.977+00:00',
  reviewerName: null,
  createdAt: '2026-11-11T00:00:00Z',
  ...over,
})

const form = (fields: Record<string, string>) => {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) f.set(k, v)
  return f
}

describe('approvalOf', () => {
  it('is kept only when the newest review is Keep on the current recipe version', () => {
    expect(approvalOf(null, '2026-11-06T05:19:44.977Z')).toBe('none')
    expect(approvalOf(review(), '2026-11-06T05:19:44.977Z')).toBe('kept')
    expect(approvalOf(review({ verdict: 'fix' }), '2026-11-06T05:19:44.977Z')).toBe('fix')
    expect(approvalOf(review({ verdict: 'drop' }), '2026-11-06T05:19:44.977Z')).toBe('drop')
    // The recipe was rebuilt after the Keep.
    expect(approvalOf(review(), '2026-11-12T00:00:00Z')).toBe('stale')
    expect(approvalOf(review(), null)).toBe('stale')
  })
})

describe('lines', () => {
  it('reads and replaces the our-version lines, keeping every other field', () => {
    const lines = recipeLines(recipe)
    expect(lines.hook).toBe('Meet my new pair.')
    expect(lines.script.map((l) => l.line)).toEqual(['Meet my new pair.', 'So light.'])
    const next = applyLines(recipe, { ...lines, hook: 'New hook' }) as { ourVersion: Record<string, unknown> }
    expect(next.ourVersion.hook).toBe('New hook')
    expect(next.ourVersion.product).toBe('sneaker')
  })

  it("uses the newest review's lines over the recipe's own", () => {
    const edited = { ...recipeLines(recipe), cta: 'Get yours' }
    expect(currentLines(recipe, review({ lines: edited })).cta).toBe('Get yours')
    expect(currentLines(recipe, review()).cta).toBe('Shop now')
  })

  it('applies edits, removes emptied script lines and spots no change', () => {
    const now = recipeLines(recipe)
    expect(editedLines(now, form({}))).toEqual({ lines: now, changed: false })
    const res = editedLines(now, form({ 'line.hook': '  A  better   hook ', 'line.script.1': '', 'line.cta': '' }))
    if ('error' in res) throw new Error(res.error)
    expect(res.changed).toBe(true)
    expect(res.lines.hook).toBe('A better hook')
    expect(res.lines.cta).toBeNull()
    expect(res.lines.script.map((l) => l.line)).toEqual(['Meet my new pair.'])
    expect(res.lines.script[0].startSec).toBe(0)
  })

  it('refuses a line that is too long', () => {
    expect(editedLines(recipeLines(recipe), form({ 'line.cta': 'x'.repeat(121) }))).toEqual({ error: 'Keep each line under 120 characters.' })
  })
})

describe('parseRecipeReviewForm', () => {
  it('needs a verdict, and a comment for Fix and Drop', () => {
    expect(parseRecipeReviewForm(form({ adItemId: AD, basedOn: '' }))).toEqual({ ok: false, error: 'Pick Keep, Fix or Drop.' })
    expect(parseRecipeReviewForm(form({ adItemId: AD, verdict: 'fix', basedOn: '' })).ok).toBe(false)
    expect(parseRecipeReviewForm(form({ adItemId: AD, verdict: 'keep', basedOn: '' }))).toEqual({
      ok: true,
      value: { adItemId: AD, verdict: 'keep', comment: '', basedOn: '' },
    })
    expect(parseRecipeReviewForm(form({ adItemId: 'nope', verdict: 'keep', basedOn: '' }))).toEqual({ ok: false, error: 'This recipe could not be found.' })
  })
})

it('latestRecipeReviewByAd keeps the first (newest) review per ad', () => {
  const m = latestRecipeReviewByAd([review({ id: 'new' }), review({ id: 'old' })])
  expect(m.get(AD)?.id).toBe('new')
})
