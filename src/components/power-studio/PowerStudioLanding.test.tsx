import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}))

import { PowerStudioLanding } from './PowerStudioLanding'

/** Reports every observed element as on screen, so thumbnails load their media. */
class OnScreenObserver {
  constructor(private readonly callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    this.callback([{ isIntersecting: true, intersectionRatio: 1, target } as IntersectionObserverEntry], this as never)
  }
  unobserve() {}
  disconnect() {}
  takeRecords() { return [] }
}

describe('PowerStudioLanding', () => {
  beforeEach(() => { vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {}) })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })
  it('shows Fish template cards, then a preview before fill-in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ projects: [] }),
    })))

    render(<PowerStudioLanding />)

    expect(screen.getByRole('heading', { name: 'Start from a template, or a blank canvas.' })).toBeInTheDocument()
    // ENG-1244: the headline stands alone, with no description or "More are coming" line under it.
    expect(screen.queryByText(/already wired/)).not.toBeInTheDocument()
    expect(screen.queryByText(/More are coming/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Power Studio' })).toHaveAttribute('aria-current', 'page')
    const templates = screen.getByRole('list', { name: 'Power Studio templates' })
    expect(within(templates).getAllByRole('article')).toHaveLength(3)
    expect(within(templates).getByRole('heading', { name: 'UGC ad' })).toBeInTheDocument()
    expect(within(templates).getByText('A person holds your product and talks to camera.')).toBeInTheDocument()
    expect(within(templates).getAllByRole('button', { name: /^Create this style:/ })).toHaveLength(3)
    expect(screen.queryByText(/s video/)).not.toBeInTheDocument()
    expect(screen.queryByText(/\d+ blocks/)).not.toBeInTheDocument()
    expect(screen.queryByText(/about \d+ credits/)).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Blank canvas' })).toBeInTheDocument()
    expect(screen.getByText('Nothing started yet. Templates stay up above.')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Create this style: UGC ad' }))
    expect(screen.getByRole('heading', { name: 'UGC ad' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Use this template' })).toBeInTheDocument()
    expect(screen.queryByText(/s video/)).not.toBeInTheDocument()
    expect(screen.queryByText(/\d+ blocks/)).not.toBeInTheDocument()
    expect(screen.queryByText(/about \d+ credits/)).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Back to Power Studio' }))
    expect(screen.getByRole('heading', { name: 'Start from a template, or a blank canvas.' })).toBeInTheDocument()
  })

  it('opens a template as a recipe, and its recipe opens the UGC canvas', async () => {
    push.mockReset()
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return { ok: true, json: async () => ({ project: { id: 'ugc-2' } }) }
      }
      return { ok: true, json: async () => ({ projects: [] }) }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<PowerStudioLanding />)
    await userEvent.click(screen.getByRole('button', { name: 'Create this style: UGC ad' }))
    expect(screen.getByRole('heading', { name: 'Templates' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'UGC ad. Open the recipe' }).closest('article')).toHaveClass('ring-2')
    expect(screen.getByRole('button', { name: 'Product hero. Open the recipe' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'UGC ad. Open the recipe' }))

    const dialog = screen.getByRole('dialog', { name: 'UGC ad' })
    expect(dialog).toHaveTextContent(/Vertical 9:16, exactly 12 seconds/)
    expect(dialog).toHaveTextContent('Seedance 2.5')
    expect(screen.getByRole('button', { name: 'Copy prompt' })).toBeInTheDocument()
    expect(dialog).not.toHaveTextContent(/credits/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use this template' }))

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/power-studio/projects',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ templateId: 'ugc_ad', name: 'UGC ad' }) }),
    )
    expect(push).toHaveBeenCalledWith('/dashboard/power-studio/ugc-2')
  })

  it('opens a UGC canvas from Use this template', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return { ok: true, json: async () => ({ project: { id: 'ugc-1' } }) }
      }
      return { ok: true, json: async () => ({ projects: [] }) }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<PowerStudioLanding />)
    await userEvent.click(screen.getByRole('button', { name: 'Create this style: UGC ad' }))
    await userEvent.click(screen.getByRole('button', { name: 'Use this template' }))

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/power-studio/projects',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ templateId: 'ugc_ad', name: 'UGC ad' }),
      }),
    )
    expect(push).toHaveBeenCalledWith('/dashboard/power-studio/ugc-1')
  })

  it('opens Extend as its own saved project', async () => {
    push.mockReset()
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return { ok: true, json: async () => ({ project: { id: 'extend-1' } }) }
      }
      return { ok: true, json: async () => ({ projects: [] }) }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<PowerStudioLanding />)
    await userEvent.click(screen.getByRole('button', { name: 'Create this style: Extend a clip' }))
    await userEvent.click(screen.getByRole('button', { name: 'Use this template' }))

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/power-studio/projects',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ templateId: 'extend', name: 'Extend +5' }),
      }),
    )
    expect(push).toHaveBeenCalledWith('/dashboard/power-studio/extend-1')
  })

  it('previews Extend a clip with a finished example before opening the canvas', async () => {
    push.mockReset()
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return { ok: true, json: async () => ({ project: { id: 'extend-2' } }) }
      }
      return { ok: true, json: async () => ({ projects: [] }) }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<PowerStudioLanding />)
    await userEvent.click(screen.getByRole('button', { name: 'Create this style: Extend a clip' }))

    expect(screen.getByRole('heading', { level: 1, name: 'Extend a clip' })).toBeInTheDocument()
    expect(screen.getByText('Keep a finished clip going. Add 5 or 10 new seconds.')).toBeInTheDocument()
    expect(screen.getByText('Finished result · Original + 5s')).toBeInTheDocument()
    expect(screen.getByText('00:00 — 00:05 · Original')).toBeInTheDocument()
    expect(screen.getByText('00:05 — 00:10 · +5s added')).toBeInTheDocument()
    expect(screen.getByText(/^10 seconds total/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'What happens after the last frame?' })).toBeInTheDocument()
    expect(screen.getByText('Grandstand dive.mp4')).toBeInTheDocument()
    expect(screen.getByText('Your original · 5 seconds')).toBeInTheDocument()
    const lengths = screen.getByRole('list', { name: 'Add to the end' })
    expect(within(lengths).getByText('+5s')).toHaveAttribute('aria-current', 'true')
    expect(within(lengths).getByText('+10s')).not.toHaveAttribute('aria-current')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/power-studio/projects', expect.objectContaining({ method: 'POST' }))

    await userEvent.click(screen.getByRole('button', { name: 'Play the finished result' }))
    const player = screen.getByLabelText('Finished result')
    expect(player).toHaveAttribute('src', '/power-studio/showreel/extend-f1.mp4')
    expect(player).toHaveFocus()

    await userEvent.click(screen.getByRole('button', { name: 'Use my own clip' }))
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/power-studio/projects',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ templateId: 'extend', name: 'Extend +5' }) }),
    )
    expect(push).toHaveBeenCalledWith('/dashboard/power-studio/extend-2')
  })

  it('starts a blank canvas from the Extend preview', async () => {
    push.mockReset()
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => ({
      ok: true,
      json: async () => init?.method === 'POST' ? { project: { id: 'blank-1' } } : { projects: [] },
    }))
    vi.stubGlobal('fetch', fetchMock)

    render(<PowerStudioLanding />)
    await userEvent.click(screen.getByRole('button', { name: 'Create this style: Extend a clip' }))
    await userEvent.click(screen.getByRole('button', { name: 'Start blank' }))

    expect(fetchMock).toHaveBeenCalledWith('/api/power-studio/projects', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ name: 'Untitled project' }),
    }))
    expect(push).toHaveBeenCalledWith('/dashboard/power-studio/blank-1')

    await userEvent.click(screen.getByRole('button', { name: 'Back to Power Studio' }))
    expect(screen.getByRole('heading', { name: 'Start from a template, or a blank canvas.' })).toBeInTheDocument()
  })

  it('recreates UGC directly without running any generation', async () => {
    push.mockReset()
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => ({
      ok: true,
      json: async () => init?.method === 'POST' ? { project: { id: 'ugc-direct' } } : { projects: [] },
    }))
    vi.stubGlobal('fetch', fetchMock)
    render(<PowerStudioLanding />)

    await userEvent.click(screen.getByRole('button', { name: 'Create this style: Product hero' }))
    await userEvent.click(screen.getByRole('button', { name: 'Recreate UGC ad' }))

    expect(fetchMock).toHaveBeenCalledWith('/api/power-studio/projects', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ templateId: 'ugc_ad', name: 'UGC ad' }),
    }))
    expect(push).toHaveBeenCalledWith('/dashboard/power-studio/ugc-direct')
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('generate'))).toBe(false)
  })

  it('draws each saved project as its canvas board, even when it has outputs', async () => {
    vi.stubGlobal('IntersectionObserver', OnScreenObserver)
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        projects: [{
          id: 'p1',
          name: 'F1',
          templateId: null,
          createdAt: '2026-09-28T00:00:00.000Z',
          updatedAt: '2026-09-28T00:00:00.000Z',
          preview: {
            cubeCount: 2,
            nodes: [
              { id: 'prompt-1', kind: 'prompt', label: 'Hook line', text: 'A car leaves the pit lane', x: 0, y: 0, previewUrl: null, previewKind: null },
              { id: 'image-1', kind: 'imageGen', label: 'Still', text: '', x: 320, y: 0, previewUrl: 'https://cdn/still.png', previewKind: 'image' },
              { id: 'video-1', kind: 'videoGen', label: 'Clip', text: '', x: 640, y: 0, previewUrl: 'https://cdn/clip.mp4', previewKind: 'video' },
            ],
            edges: [
              { id: 'e1', source: 'prompt-1', target: 'image-1' },
              { id: 'e2', source: 'image-1', target: 'video-1' },
            ],
          },
          coverUrls: ['https://cdn/still.png', 'https://cdn/clip.mp4'],
        }],
      }),
    })))

    render(<PowerStudioLanding />)

    const card = await screen.findByRole('link', { name: 'Open project F1' })
    const board = within(card).getByTestId('project-canvas-preview')
    expect(within(board).getByText('Hook line')).toBeInTheDocument()
    expect(within(board).getByText('A car leaves the pit lane')).toBeInTheDocument()
    expect(within(board).getByText('Still')).toBeInTheDocument()
    expect(within(board).getByText('Clip')).toBeInTheDocument()
    expect(board.querySelectorAll('path')).toHaveLength(2)
    // Outputs sit inside their blocks. No single output takes over the card.
    expect(card.querySelectorAll('img')).toHaveLength(1)
    expect(card.querySelectorAll('video')).toHaveLength(1)
    expect(card.querySelector('img')?.closest('[data-testid="project-canvas-preview"]')).toBe(board)
  })

  it('signs every thumbnail block in batches the resign route accepts', async () => {
    vi.stubGlobal('IntersectionObserver', OnScreenObserver)
    const urls = Array.from({ length: 45 }, (_, index) => `https://cdn/p${index}.png`)
    const projects = urls.map((url, index) => ({
      id: `p${index}`,
      name: `Canvas ${index}`,
      templateId: null,
      createdAt: '2026-09-28T00:00:00.000Z',
      updatedAt: '2026-09-28T00:00:00.000Z',
      preview: {
        cubeCount: 1,
        nodes: [{ id: 'image-1', kind: 'imageGen', label: 'Still', text: '', x: 0, y: 0, previewUrl: url, previewKind: 'image' }],
        edges: [],
      },
      coverUrls: [url],
    }))
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/power-studio/resign-previews') {
        const body = JSON.parse(String(init?.body)) as { urls: string[] }
        return { ok: true, json: async () => ({ urls: Object.fromEntries(body.urls.map(url => [url, `${url}?signed=1`])) }) }
      }
      return { ok: true, json: async () => ({ projects }) }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<PowerStudioLanding />)

    const last = await screen.findByRole('link', { name: 'Open project Canvas 44' })
    await vi.waitFor(() => expect(last.querySelector('img')).toHaveAttribute('src', 'https://cdn/p44.png?signed=1'))
    const batches = fetchMock.mock.calls
      .filter(([input]) => String(input) === '/api/power-studio/resign-previews')
      .map(([, init]) => (JSON.parse(String(init?.body)) as { urls: string[] }).urls)
    expect(batches.map(batch => batch.length)).toEqual([40, 5])
    expect(batches[0][0]).toBe('https://cdn/p0.png')
  })

  it('keeps the templates and blocks a new canvas at 50 projects', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        projects: Array.from({ length: 50 }, (_, index) => ({
          id: `p${index}`,
          name: `Canvas ${index}`,
          templateId: null,
          createdAt: '2026-09-28T00:00:00.000Z',
          updatedAt: '2026-09-28T00:00:00.000Z',
          preview: { cubeCount: 0, nodes: [], edges: [], coverUrls: [] },
          coverUrls: [],
        })),
      }),
    })))

    render(<PowerStudioLanding />)

    expect(await screen.findByLabelText('You have 50 canvases')).toHaveTextContent(
      "That's the most we keep for now. Delete one you don't need, then start a new one.",
    )
    expect(screen.getByRole('button', { name: 'Blank canvas' })).toBeDisabled()
    expect(screen.getAllByRole('button', { name: /^Create this style:/ })).toHaveLength(3)
  })
})
