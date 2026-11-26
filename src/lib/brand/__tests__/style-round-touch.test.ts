// @vitest-environment node
/**
 * ENG-2419 — recording activity on a round (which waits for the removal's lock), skipped while the round
 * is fresh; and a new picture deduped onto another round's slide touches that round, then re-checks it.
 */
import { describe, expect, it, vi } from 'vitest'

import { claimDedupedStylePicture, touchStyleRound } from '@/lib/brand/style-round-touch'

const WS = '11111111-1111-4111-8111-111111111111'
const KIT = '22222222-2222-4222-8222-222222222222'
const R1 = '33333333-3333-4333-8333-333333333333'
const R2 = '44444444-4444-4444-8444-444444444444'
const PIC = '55555555-5555-4555-8555-555555555555'

function fake(opts: { touchError?: { code?: string; message: string }; pictureLeft?: boolean } = {}) {
  const calls: string[] = []
  const filters: Array<[string, string, unknown]> = []
  const client = {
    from: (table: string) => {
      if (table === 'brand_style_generations') {
        const chain = {
          update: (patch: unknown) => { calls.push(`touch ${JSON.stringify(Object.keys(patch as object))}`); return chain },
          eq: (column: string, value: unknown) => { filters.push(['eq', column, value]); return chain },
          lt: async (column: string, value: unknown) => { filters.push(['lt', column, value]); return { error: opts.touchError ?? null } },
        }
        return chain
      }
      expect(table).toBe('brand_kit_assets')
      return { select: () => ({ eq: () => ({ maybeSingle: async () => { calls.push('reread'); return { data: opts.pictureLeft === false ? null : { id: PIC }, error: null } } }) }) }
    },
  }
  return { client, calls, filters }
}

describe('touchStyleRound (ENG-2419)', () => {
  it('writes only last_touched_at, only on a round not touched in the last hour', async () => {
    const db = fake()
    const before = Date.now()
    await touchStyleRound(db.client as never, WS, R1)
    expect(db.calls).toEqual(['touch ["last_touched_at"]'])
    expect(db.filters).toContainEqual(['eq', 'id', R1])
    expect(db.filters).toContainEqual(['eq', 'client_workspace_id', WS])
    const lt = db.filters.find(([kind]) => kind === 'lt')!
    expect(lt[1]).toBe('last_touched_at')
    expect(Math.abs(Date.parse(lt[2] as string) - (before - 3_600_000))).toBeLessThan(5_000)
  })

  it('throws for an action, logs for a view, and lets a database without the column through', async () => {
    await expect(touchStyleRound(fake({ touchError: { message: 'down' } }).client as never, WS, R1)).rejects.toThrow(/could not record activity/)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(touchStyleRound(fake({ touchError: { message: 'down' } }).client as never, WS, R1, { quiet: true })).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
    await expect(touchStyleRound(fake({ touchError: { code: 'PGRST204', message: 'no column' } }).client as never, WS, R1)).resolves.toBeUndefined()
  })
})

describe('claimDedupedStylePicture (ENG-2419)', () => {
  const slideOf = (round: string) => `${WS}/${KIT}/style-sets/${round}/A/v1/0.png`

  it('a match in another round\'s folder touches that round first, then re-reads the picture', async () => {
    const db = fake()
    await expect(claimDedupedStylePicture(db.client as never, { id: PIC, storagePath: slideOf(R1) }, R2)).resolves.toBe(true)
    expect(db.calls).toEqual(['touch ["last_touched_at"]', 'reread'])
    expect(db.filters).toContainEqual(['eq', 'id', R1])
    expect(db.filters).toContainEqual(['eq', 'client_workspace_id', WS])
  })

  it('says so when the picture was removed meanwhile, so the caller stores its own row', async () => {
    await expect(claimDedupedStylePicture(fake({ pictureLeft: false }).client as never, { id: PIC, storagePath: slideOf(R1) })).resolves.toBe(false)
  })

  it('an upload, a read, or the painting round\'s own slide needs nothing', async () => {
    for (const storagePath of [`${WS}/${KIT}/${'a'.repeat(40)}.png`, null, slideOf(R2)]) {
      const db = fake()
      await expect(claimDedupedStylePicture(db.client as never, { id: PIC, storagePath }, R2)).resolves.toBe(true)
      expect(db.calls).toEqual([])
    }
  })
})
