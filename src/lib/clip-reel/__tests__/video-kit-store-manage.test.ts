// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { clearVideoKitDefault, deleteVideoKit, renameVideoKit, resolveVideoKit, setVideoKitDefault, setVideoKitSubtitles } from '../video-kit-store'
import { videoPreset } from '../video-kit-presets'

type Row = Record<string, unknown>
function fake(rows: Row[]) {
  let seq = 0
  const query = () => {
    const filters: Array<(r: Row) => boolean> = []
    let patch: Row | null = null
    let insert: Row | null = null
    let del = false
    let head = false
    const run = () => {
      if (insert) { const row = { id: `00000000-0000-4000-8000-00000000000${++seq}`, is_kit_default: false, created_at: new Date().toISOString(), ...insert }; rows.push(row); return [row] }
      const hit = rows.filter((r) => filters.every((f) => f(r)))
      if (patch) for (const r of hit) Object.assign(r, patch)
      if (del) for (const r of hit) rows.splice(rows.indexOf(r), 1)
      return hit
    }
    const chain: Record<string, unknown> = {
      select: (_c?: string, opts?: { head?: boolean }) => { head = Boolean(opts?.head); return chain },
      insert: (r: Row) => { insert = r; return chain },
      update: (p: Row) => { patch = p; return chain },
      delete: () => { del = true; return chain },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return chain },
      neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return chain },
      in: (c: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[c])); return chain },
      not: (c: string) => { filters.push((r) => r[c] != null); return chain },
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => ({ data: run()[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown) => { const hit = run(); return resolve(head ? { count: hit.length, data: null, error: null } : { data: hit, error: null }) },
    }
    return chain
  }
  return { from: () => query() }
}

const WS = 'ws-1'
const saved = (over: Row = {}): Row => ({ id: '11111111-1111-4111-8111-111111111111', client_workspace_id: WS, name: 'Our look', status: 'confirmed', kit: videoPreset('evolving_carousel'), format: 'carousel', origin: 'learned', is_kit_default: false, description: null, ...over })

describe('managing video styles (ENG-1273)', () => {
  it('a ready-made look becomes the default by being saved once, then picked', async () => {
    const rows: Row[] = []
    const svc = fake(rows) as never
    const first = await setVideoKitDefault(svc, WS, { presetId: 'evolving_reel' })
    expect(first.ok).toBe(true)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ origin: 'preset', description: 'preset:evolving_reel', format: 'reel', is_kit_default: true, status: 'confirmed' })
    // Picked again: the same row, never a second copy.
    await setVideoKitDefault(svc, WS, { presetId: 'evolving_reel' })
    expect(rows).toHaveLength(1)
    // The chat now makes reels in it.
    expect((await resolveVideoKit(svc, WS, 'reel')).styleId).toBe(rows[0].id)
  })

  it('one default per format: picking another clears the first; clearing goes back to the house look', async () => {
    const rows: Row[] = [saved({ is_kit_default: true })]
    const svc = fake(rows) as never
    await setVideoKitDefault(svc, WS, { presetId: 'cream_editorial' })
    expect(rows.filter((r) => r.is_kit_default).map((r) => r.description)).toEqual(['preset:cream_editorial'])
    // ENG-1708 — the Styles screen's default for this format moves with the kit default.
    expect(rows.filter((r) => r.is_style_default).map((r) => r.description)).toEqual(['preset:cream_editorial'])
    await clearVideoKitDefault(svc, WS, 'carousel')
    expect(rows.some((r) => r.is_kit_default)).toBe(false)
    expect(rows.some((r) => r.is_style_default)).toBe(false)
    expect((await resolveVideoKit(svc, WS, 'carousel')).ref).toBe('preset:cream_editorial')
  })

  it('renames within limits, switches subtitles off in the style itself, deletes only its own brand\'s rows', async () => {
    const rows: Row[] = [saved()]
    const svc = fake(rows) as never
    expect(await renameVideoKit(svc, WS, rows[0].id as string, '  ')).toMatchObject({ ok: false, status: 422 })
    expect(await renameVideoKit(svc, WS, rows[0].id as string, 'Weekly roundup')).toMatchObject({ ok: true })
    expect(rows[0].name).toBe('Weekly roundup')
    await setVideoKitSubtitles(svc, WS, { styleId: rows[0].id as string }, false)
    expect((rows[0].kit as { subtitles: { show: boolean } }).subtitles.show).toBe(false)
    expect(await deleteVideoKit(svc, 'ws-2', rows[0].id as string)).toMatchObject({ ok: false, status: 404 })
    expect(await deleteVideoKit(svc, WS, rows[0].id as string)).toMatchObject({ ok: true })
    expect(rows).toHaveLength(0)
  })

  it('the house look\'s subtitles can be turned off; a picked look is drawn from the code with that choice', async () => {
    const rows: Row[] = []
    const svc = fake(rows) as never
    expect(await setVideoKitSubtitles(svc, WS, { presetId: 'evolving_reel' }, false)).toMatchObject({ ok: true })
    expect(rows).toHaveLength(1)
    await setVideoKitDefault(svc, WS, { presetId: 'evolving_reel' })
    const resolved = await resolveVideoKit(svc, WS, 'reel')
    expect(resolved.kit.subtitles.show).toBe(false)
    expect(resolved.kit.pages).toEqual(videoPreset('evolving_reel').pages)
  })

  it('an unconfirmed style cannot be the default', async () => {
    const rows: Row[] = [saved({ status: 'learning' })]
    expect(await setVideoKitDefault(fake(rows) as never, WS, { styleId: rows[0].id as string })).toMatchObject({ ok: false, status: 409 })
  })
})
