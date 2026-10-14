import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
}))

import { PowerStudioLanding } from './PowerStudioLanding'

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
    expect(screen.getAllByRole('button', { name: /^Open template:/ })).toHaveLength(3)
    expect(screen.queryByText(/s video/)).not.toBeInTheDocument()
    expect(screen.queryByText(/\d+ blocks/)).not.toBeInTheDocument()
    expect(screen.queryByText(/about \d+ credits/)).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Blank canvas' })).toBeInTheDocument()
    expect(screen.getByText('Nothing started yet. Templates stay up above.')).toBeInTheDocument()

    await userEvent.click(screen.getAllByRole('button', { name: /^Open template:/ })[0])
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
    await userEvent.click(screen.getAllByRole('button', { name: /^Open template:/ })[0])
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
    await userEvent.click(screen.getAllByRole('button', { name: /^Open template:/ })[0])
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
    await userEvent.click(screen.getAllByRole('button', { name: /^Open template:/ })[2])
    await userEvent.click(screen.getByRole('button', { name: 'Open Extend' }))

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/power-studio/projects',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ templateId: 'extend', name: 'Extend +5' }),
      }),
    )
    expect(push).toHaveBeenCalledWith('/dashboard/power-studio/extend-1')
  })

  it('recreates UGC directly without running any generation', async () => {
    push.mockReset()
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => ({
      ok: true,
      json: async () => init?.method === 'POST' ? { project: { id: 'ugc-direct' } } : { projects: [] },
    }))
    vi.stubGlobal('fetch', fetchMock)
    render(<PowerStudioLanding />)

    await userEvent.click(screen.getByRole('button', { name: 'Recreate UGC ad' }))

    expect(fetchMock).toHaveBeenCalledWith('/api/power-studio/projects', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ templateId: 'ugc_ad', name: 'UGC ad' }),
    }))
    expect(push).toHaveBeenCalledWith('/dashboard/power-studio/ugc-direct')
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('generate'))).toBe(false)
  })

  it('draws each saved project as its canvas graph', async () => {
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
              { id: 'prompt-1', kind: 'prompt', label: 'Hook line', x: 0, y: 0, previewUrl: null, previewKind: null },
              { id: 'video-1', kind: 'videoGen', label: 'Clip', x: 280, y: 0, previewUrl: null, previewKind: null },
            ],
            edges: [{ id: 'e1', source: 'prompt-1', target: 'video-1' }],
          },
          coverUrls: [],
        }],
      }),
    })))

    render(<PowerStudioLanding />)

    expect(await screen.findByRole('link', { name: 'Open project F1' })).toBeInTheDocument()
    expect(screen.getByText('Hook line')).toBeInTheDocument()
    expect(screen.getByText('Clip')).toBeInTheDocument()
    expect(screen.queryByText('Canvas')).not.toBeInTheDocument()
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
    expect(screen.getAllByRole('button', { name: /^Open template:/ })).toHaveLength(3)
  })
})
