import { describe, expect, it, vi } from 'vitest'
import { loadBrandEndCardSetting, parseEndCardHandle, safeEndCardHandle } from '../end-card-setting'

function clientReturning(result: { data: unknown; error: unknown }) {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    maybeSingle: vi.fn(async () => result),
  }
  return { from: vi.fn(() => builder) } as never
}

describe('ENG-997 — the follow slide setting', () => {
  it('reads the switch and handle from the workspace\'s own kit', async () => {
    const client = clientReturning({ data: { brand_kits: { always_end_card: true, end_card_handle: 'a47news' } }, error: null })
    await expect(loadBrandEndCardSetting(client, 'ws-1')).resolves.toEqual({ always: true, handle: 'a47news' })
  })

  it('is off with no workspace, no kit, or a failed read (today\'s behaviour)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(loadBrandEndCardSetting(clientReturning({ data: null, error: null }), null)).resolves.toEqual({ always: false, handle: null })
    await expect(loadBrandEndCardSetting(clientReturning({ data: { brand_kits: null }, error: null }), 'ws-1')).resolves.toEqual({ always: false, handle: null })
    await expect(loadBrandEndCardSetting(clientReturning({ data: null, error: { message: 'column does not exist' } }), 'ws-1')).resolves.toEqual({ always: false, handle: null })
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('only `true` switches it on', async () => {
    const client = clientReturning({ data: { brand_kits: [{ always_end_card: 'true', end_card_handle: 'not a handle!' }] }, error: null })
    await expect(loadBrandEndCardSetting(client, 'ws-1')).resolves.toEqual({ always: false, handle: null })
  })

  it('ENG-2330 — a product brand also says how its carousels end; another brand never does', async () => {
    const read = (origin: string, kit: Record<string, unknown>) => loadBrandEndCardSetting(clientReturning({ data: { origin, brand_kits: kit }, error: null }), 'ws-1')
    await expect(read('chat', { always_end_card: false, video_config: {} })).resolves.toEqual({ always: false, handle: null, ending: 'product' })
    await expect(read('chat', { always_end_card: true, video_config: { carouselEnding: 'last_point' } })).resolves.toMatchObject({ always: true, ending: 'follow' })
    await expect(read('chat', { video_config: { carouselEnding: 'last_point', carouselEndingLine: 'Baked today' } })).resolves.toEqual({ always: false, handle: null, ending: 'last_point', endingLine: 'Baked today' })
    await expect(read('mission_control', { always_end_card: false, video_config: { carouselEnding: 'product' } })).resolves.toEqual({ always: false, handle: null })
  })

  it('ENG-2330 — a product brand whose kit could not be read still has no follow card it did not choose', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const results = [{ data: null, error: { message: 'timeout' } }, { data: { origin: 'chat' }, error: null }]
    const builder = { select: () => builder, eq: () => builder, maybeSingle: async () => results.shift() }
    await expect(loadBrandEndCardSetting({ from: () => builder } as never, 'ws-1')).resolves.toEqual({ always: false, handle: null, ending: 'product' })
    warn.mockRestore()
  })

  it('parses a handle: @ dropped, empty is none, anything else refused', () => {
    expect(parseEndCardHandle(' @a47.news ')).toBe('a47.news')
    expect(parseEndCardHandle('')).toBeNull()
    expect(parseEndCardHandle(null)).toBeNull()
    expect(() => parseEndCardHandle('follow us')).toThrow(/letters, numbers/)
    expect(() => parseEndCardHandle('x'.repeat(31))).toThrow()
    expect(() => parseEndCardHandle(42)).toThrow()
    expect(safeEndCardHandle('bad handle')).toBeNull()
  })
})
