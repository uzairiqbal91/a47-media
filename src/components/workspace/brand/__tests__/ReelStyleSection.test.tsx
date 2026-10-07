/** ENG-1036 — the reel style picker: three styles in the brand's look, one tap saves, default is template 1. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import { ReelStyleSection } from '../ReelStyleSection'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

function serve(selected = 'headline_top', writes: unknown[] = []) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      writes.push(JSON.parse(String(init.body)))
      return { ok: true, json: async () => ({ success: true }) }
    }
    return {
      ok: true,
      json: async () => ({
        selected,
        logo: true,
        previews: ['headline_top', 'headline_strip', 'brand_frame'].map((template) => ({ template, portrait: PNG, landscape: PNG })),
      }),
    }
  })
  return writes
}

describe('ReelStyleSection', () => {
  it('previews that could not be drawn still leave all three styles pickable', async () => {
    const writes: unknown[] = []
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'POST') { writes.push(JSON.parse(String(init.body))); return { ok: true, json: async () => ({}) } }
      return { ok: true, json: async () => ({ selected: 'headline_top', logo: false, previews: null }) }
    })
    render(<ReelStyleSection workspaceId="ws-1" />)
    expect(await screen.findAllByRole('radio')).toHaveLength(3)
    expect(screen.getByRole('alert').textContent).toMatch(/you can still pick a style/)
    fireEvent.click(screen.getByRole('radio', { name: /Headline strip/ }))
    await waitFor(() => expect(writes).toEqual([{ reel_template: 'headline_strip' }]))
  })

  it('never reads the choice from a cache (a stale answer would tick the old style)', async () => {
    serve()
    render(<ReelStyleSection workspaceId="ws-1" />)
    await screen.findAllByRole('radio')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: 'no-store' })
  })

  it('shows the three styles, upright and wide, with the chosen one ticked and template 1 marked default', async () => {
    serve('headline_strip')
    render(<ReelStyleSection workspaceId="ws-1" />)
    const radios = await screen.findAllByRole('radio')
    expect(radios).toHaveLength(3)
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
    expect(screen.getAllByText('Upright video')).toHaveLength(3)
    expect(screen.getAllByText('Wide video')).toHaveLength(3)
    expect(screen.getByText('Default')).toBeTruthy()
  })

  it('one tap saves the style through the brand kit', async () => {
    const writes = serve('headline_top')
    render(<ReelStyleSection workspaceId="ws-1" />)
    fireEvent.click(await screen.findByRole('radio', { name: /Brand frame/ }))
    await waitFor(() => expect(writes).toEqual([{ reel_template: 'brand_frame' }]))
    await waitFor(() => expect(screen.getByRole('radio', { name: /Brand frame/ }).getAttribute('aria-checked')).toBe('true'))
  })

  it('a reviewer who cannot edit sees the styles but cannot change them', async () => {
    const writes = serve()
    render(<ReelStyleSection workspaceId="ws-1" canEdit={false} />)
    const radio = await screen.findByRole('radio', { name: /Brand frame/ })
    expect(radio.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(radio)
    expect(writes).toHaveLength(0)
  })
})
