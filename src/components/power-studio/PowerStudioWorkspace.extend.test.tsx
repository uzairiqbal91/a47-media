import { render, screen, waitFor } from '@testing-library/react'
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

const PROJECT_ID = '44444444-4444-4444-8444-444444444444'

describe('PowerStudioWorkspace extend project', () => {
  it('reloads the saved board and keeps later edits on that project', async () => {
    const graph = extendBoardGraph({ prompt: 'she waves', addedSeconds: 10 })
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        return {
          ok: true,
          json: async () => ({
            project: {
              id: PROJECT_ID,
              name: 'Extend +5',
              templateId: 'extend',
              graphState: JSON.parse(String(init.body)).graphState,
              createdAt: '2026-09-30T00:00:00.000Z',
              updatedAt: '2026-09-30T00:00:02.000Z',
            },
          }),
        }
      }
      if (String(url) === `/api/power-studio/projects/${PROJECT_ID}`) {
        return {
          ok: true,
          json: async () => ({
            project: {
              id: PROJECT_ID,
              name: 'Extend +5',
              templateId: 'extend',
              graphState: graph,
              createdAt: '2026-09-30T00:00:00.000Z',
              updatedAt: '2026-09-30T00:00:00.000Z',
            },
          }),
        }
      }
      return { ok: true, json: async () => ({ videos: [], urls: {} }) }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<PowerStudioWorkspace projectId={PROJECT_ID} />)

    const prompt = await screen.findByRole('textbox', { name: '3 · What happens next' })
    expect(prompt).toHaveValue('she waves')
    expect(screen.getByLabelText('Project name')).toHaveValue('Extend +5')
    expect(screen.getByRole('button', { name: '+10 s' })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.clear(prompt)
    await userEvent.type(prompt, 'the bottle tips')

    await waitFor(
      () => {
        const saved = fetchMock.mock.calls.find(call => {
          const body = (call[1] as RequestInit | undefined)?.body
          return typeof body === 'string' && body.includes('the bottle tips')
        })
        expect(saved?.[0]).toBe(`/api/power-studio/projects/${PROJECT_ID}`)
        expect((saved?.[1] as RequestInit).method).toBe('PATCH')
      },
      { timeout: 2000 },
    )
  })
})
