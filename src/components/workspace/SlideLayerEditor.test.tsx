import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

import { SlideLayerEditor } from './SlideLayerEditor'

/** ENG-2237 — the on-slide editor: prepare a slide, change a part, save, and see the saved slide with Keep / Undo. */

const HEADLINE = '00000000-0000-4000-8000-000000000003'
const LOGO = '00000000-0000-4000-8000-000000000004'
const endpoint = '/api/content-feed/co-1/render-variants/v-1/slide-layers'

const readyView = {
  canvas: { width: 1080, height: 1350 },
  originalUrl: 'https://x/painted.png',
  slideUrl: 'https://x/painted.png',
  published: false,
  split: { state: 'ready', decompositionId: 'd1' },
  layers: [
    { id: '00000000-0000-4000-8000-000000000000', role: 'base', zIndex: 0, name: 'Layer 0', box: { x: 0, y: 0, width: 1, height: 1 }, url: 'https://x/base.png' },
    { id: '00000000-0000-4000-8000-000000000001', role: 'locked', zIndex: 1, name: 'Photo', box: { x: 0, y: 0, width: 1, height: 0.5 }, url: 'https://x/photo.png' },
    { id: HEADLINE, role: 'text', zIndex: 2, name: 'Headline text', box: { x: 0.1, y: 0.6, width: 0.8, height: 0.1 }, url: 'https://x/head.png' },
    { id: LOGO, role: 'logo', zIndex: 3, name: 'Logo', box: { x: 0.8, y: 0.04, width: 0.15, height: 0.07 }, url: 'https://x/logo.png' },
  ],
  edits: [],
  accentColor: '#f6b903',
  expiresAt: null,
}

let posts: Array<Record<string, unknown>> = []

beforeEach(() => {
  posts = []
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST' && url === endpoint) {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      posts.push(body)
      if (body.action === 'split') return new Response(JSON.stringify({ split: { state: 'working' } }), { status: 202 })
      if (body.action === 'undo') return new Response(JSON.stringify({ ok: true }), { status: 200 })
      return new Response(JSON.stringify({ outcome: { status: 'applied', variant_id: 'v-2', at: 'n' }, variantId: 'v-2', imageUrl: 'https://x/edited.png', previousVariantId: 'v-1' }), { status: 200 })
    }
    if (url.endsWith('/select')) return new Response(JSON.stringify({ ok: true }), { status: 200 })
    return new Response(JSON.stringify(readyView), { status: 200 })
  }) as unknown as typeof fetch
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SlideLayerEditor', () => {
  it('offers the words and the logo to move, never the photo', async () => {
    render(<SlideLayerEditor contentId="co-1" variantId="v-1" slideNumber={2} onSaved={async () => {}} onClose={() => {}} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Headline text' })).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Logo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Photo' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Save slide 2' })).toBeDisabled()
  })

  it('saves a change and shows the saved slide with Keep and Undo', async () => {
    const onSaved = vi.fn(async () => {})
    render(<SlideLayerEditor contentId="co-1" variantId="v-1" slideNumber={2} onSaved={onSaved} onClose={() => {}} />)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Headline text' })).toBeInTheDocument())
    fireEvent.click(screen.getByRole('button', { name: 'Shadow' }))
    fireEvent.click(screen.getByRole('button', { name: 'Highlight colour' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save slide 2' }))
    await waitFor(() => expect(screen.getByText('Slide 2 saved')).toBeInTheDocument())
    const save = posts.find((body) => body.action === 'save')!
    expect(save).toMatchObject({ slide: 2, edits: expect.arrayContaining([expect.objectContaining({ layerId: HEADLINE, shadow: true, color: '#f6b903' })]) })
    expect(typeof save.saveId).toBe('string')
    // The panel follows the saved version so the editor stays open on the result.
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ variantId: 'v-2', outcome: expect.objectContaining({ status: 'applied' }) }))
    expect(screen.getByRole('img', { name: 'Slide 2 as saved' })).toHaveAttribute('src', 'https://x/edited.png')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(posts.find((body) => body.action === 'undo')).toEqual({ action: 'undo', slide: 2, toVariantId: 'v-1', fromVariantId: 'v-2' }))
    // Only the changed part was sent: the untouched logo's own box never is.
    expect((save.edits as Array<{ layerId: string }>).map((edit) => edit.layerId)).toEqual([HEADLINE])
  })

  it('asks before the paid split, and starts it on request', async () => {
    global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        posts.push(JSON.parse(String(init.body)))
        return new Response(JSON.stringify({ split: { state: 'working' } }), { status: 202 })
      }
      return new Response(JSON.stringify({ ...readyView, split: { state: 'none' }, layers: [] }), { status: 200 })
    }) as unknown as typeof fetch
    render(<SlideLayerEditor contentId="co-1" variantId="v-1" slideNumber={2} onSaved={async () => {}} onClose={() => {}} />)
    await waitFor(() => expect(screen.getByRole('button', { name: /Prepare slide 2 for editing/ })).toBeInTheDocument())
    expect(posts).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: /Prepare slide 2 for editing/ }))
    await waitFor(() => expect(posts).toEqual([{ action: 'split', slide: 2 }]))
  })
})
