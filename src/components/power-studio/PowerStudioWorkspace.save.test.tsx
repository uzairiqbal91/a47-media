import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@xyflow/react', () => ({
  ReactFlow: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
  Background: () => null,
  BackgroundVariant: { Dots: 'dots' },
  Controls: () => null,
  Handle: () => null,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
  // Measuring never finishes in jsdom, so the overlap tidy-up stays out of the way.
  useNodesInitialized: () => false,
  useViewport: () => ({ x: 0, y: 0, zoom: 1 }),
  ViewportPortal: ({ children }: { children?: unknown }) => <div>{children as never}</div>,
  useReactFlow: () => ({ screenToFlowPosition: (point: { x: number; y: number }) => point }),
  useUpdateNodeInternals: () => () => {},
  useEdges: () => [],
  useNodes: () => [],
  addEdge: (edge: unknown, edges: unknown[]) => [...edges, edge],
  applyEdgeChanges: (_changes: unknown, edges: unknown) => edges,
  applyNodeChanges: (_changes: unknown, nodes: unknown) => nodes,
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}))

vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: 20, refresh: async () => {} }),
}))

import { extendBoardGraph } from '@/lib/power-studio/extend-graph'
import { PowerStudioWorkspace } from './PowerStudioWorkspace'

const PROJECT_ID = '55555555-5555-4555-8555-555555555555'
const LOADED_AT = '2026-11-09T07:00:00.000001+00:00'

function project(updatedAt: string, graphState: unknown) {
  return { id: PROJECT_ID, name: 'Extend +5', templateId: 'extend', graphState, createdAt: LOADED_AT, updatedAt }
}

function patches(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(call => (call[1] as RequestInit | undefined)?.method === 'PATCH')
    .map(call => JSON.parse(String((call[1] as RequestInit).body)) as { expectedUpdatedAt?: string; graphState?: unknown })
}

// ENG-1985 — saves now go one at a time and carry the `updatedAt` this tab last saw.
describe('PowerStudioWorkspace saving', () => {
  it('sends saves one at a time, each with the updatedAt the last one returned', async () => {
    const graph = extendBoardGraph({ prompt: 'she waves', addedSeconds: 10 })
    let release!: () => void
    const firstHeld = new Promise<void>(resolve => {
      release = resolve
    })
    let patchCount = 0
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        patchCount += 1
        const n = patchCount
        if (n === 1) await firstHeld
        const sent = JSON.parse(String(init.body))
        return { ok: true, status: 200, json: async () => ({ project: project(`2026-11-09T07:00:0${n}.000000+00:00`, sent.graphState) }) }
      }
      if (String(_url) === `/api/power-studio/projects/${PROJECT_ID}`) {
        return { ok: true, status: 200, json: async () => ({ project: project(LOADED_AT, graph) }) }
      }
      return { ok: true, status: 200, json: async () => ({ videos: [], urls: {} }) }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<PowerStudioWorkspace projectId={PROJECT_ID} />)
    const prompt = await screen.findByRole('textbox', { name: '3 · What happens next' })

    await userEvent.type(prompt, ' then')
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(1), { timeout: 2000 })
    await userEvent.type(prompt, ' sits')
    // The second save waits for the first, held open here.
    await new Promise(resolve => setTimeout(resolve, 900))
    expect(patches(fetchMock)).toHaveLength(1)

    await act(async () => release())
    await waitFor(() => expect(patches(fetchMock)).toHaveLength(2), { timeout: 2000 })
    const [first, second] = patches(fetchMock)
    expect(first?.expectedUpdatedAt).toBe(LOADED_AT)
    expect(second?.expectedUpdatedAt).toBe('2026-11-09T07:00:01.000000+00:00')
    expect(JSON.stringify(second?.graphState)).toContain('she waves then sits')
    await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument())
  })

  it('shows the "project changed" message on a 409 and stops saving', async () => {
    const graph = extendBoardGraph({ prompt: 'she waves', addedSeconds: 10 })
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        return { ok: false, status: 409, json: async () => ({ code: 'project_changed' }) }
      }
      if (String(url) === `/api/power-studio/projects/${PROJECT_ID}`) {
        return { ok: true, status: 200, json: async () => ({ project: project(LOADED_AT, graph) }) }
      }
      return { ok: true, status: 200, json: async () => ({ videos: [], urls: {} }) }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<PowerStudioWorkspace projectId={PROJECT_ID} />)
    const prompt = await screen.findByRole('textbox', { name: '3 · What happens next' })
    await userEvent.type(prompt, ' then')

    const alert = await screen.findByRole('alert', {}, { timeout: 2000 })
    expect(alert).toHaveTextContent('This project changed in another tab or window. Reload to get the latest version.')
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
    expect(screen.getByText('Not saved')).toBeInTheDocument()

    await userEvent.type(prompt, ' more')
    await new Promise(resolve => setTimeout(resolve, 900))
    expect(patches(fetchMock)).toHaveLength(1)
  })
})
