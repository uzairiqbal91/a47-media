import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const push = vi.fn()
const replace = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
}))

vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  useCreditBalance: () => ({ balance: 184, refresh: async () => {} }),
}))

import { deserializeGraphState } from '@/lib/power-studio/graph-state'
import { extendBoardGraph } from '@/lib/power-studio/extend-graph'
import { PowerStudioExtend, PowerStudioExtendEntry, clearExtendEntryCache } from './PowerStudioExtend'

describe('PowerStudioExtend', () => {
  beforeEach(() => {
    push.mockReset()
    replace.mockReset()
    clearExtendEntryCache()
  })

  it('lists the clip uploaded on this project, not other finished videos', () => {
    const board = deserializeGraphState(extendBoardGraph())
    const upload = board.nodes.find(node => node.id === 'upload-1')
    if (!upload) throw new Error('missing upload')
    upload.data = {
      ...upload.data,
      previewUrl: 'https://proj.supabase.co/storage/v1/object/public/ai_videos/user/uploads/cgt-20260929115308-02ury.mp4',
      label: 'cgt-20260929115308-02ury.mp4',
      status: 'done',
      durationSec: 12,
    }
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        videos: [{
          id: '11111111-1111-4111-8111-111111111111',
          status: 'completed',
          prompt: 'Vertical 9:16, 5 second clip',
          duration_sec: null,
          video_url: 'https://proj.supabase.co/other.mp4',
        }],
      }),
    })))

    render(
      <PowerStudioExtend
        projectId="44444444-4444-4444-8444-444444444444"
        initialNodes={board.nodes}
        initialEdges={board.edges}
      />,
    )

    expect(screen.getByRole('list', { name: 'Clips on this project' })).toBeInTheDocument()
    expect(screen.getByText('cgt-20260929115308-02ury.mp4')).toBeInTheDocument()
    expect(screen.getByText('12 s')).toBeInTheDocument()
    expect(screen.queryByText(/Vertical 9:16/)).not.toBeInTheDocument()
  })

  it('runs on this project instead of opening a second one', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/v1/ai-videos')) {
        return { ok: true, json: async () => ({ videos: [] }) }
      }
      return { ok: true, json: async () => ({}) }
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<PowerStudioExtend projectId="44444444-4444-4444-8444-444444444444" />)

    expect(screen.getByText(/saves as you work/)).toBeInTheDocument()
    // No clip yet: Run waits, and says why.
    expect(screen.getAllByRole('button', { name: /^Run Model/ })[0]).toBeDisabled()
    expect(screen.getByText(/Add a clip first/)).toBeInTheDocument()
    cleanup()

    const board = deserializeGraphState(extendBoardGraph())
    const withClip = board.nodes.map(node =>
      node.id === 'upload-1'
        ? { ...node, data: { ...node.data, previewUrl: 'https://proj.supabase.co/clip.mp4', durationSec: 12 } }
        : node,
    )
    render(
      <PowerStudioExtend
        projectId="44444444-4444-4444-8444-444444444444"
        initialNodes={withClip}
        initialEdges={board.edges}
      />,
    )
    const run = screen.getAllByRole('button', { name: /^Run Model/ })[0]
    expect(run).toBeEnabled()
    expect(run).toHaveAccessibleName(/\$\d+\.\d{2}$/)
    await userEvent.click(run)

    expect(fetchMock.mock.calls.some(call => call[0] === '/api/power-studio/extend-canvas')).toBe(false)
    expect(push).not.toHaveBeenCalled()
  })

  it('reopens the latest Extend project from the Extend address', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({
        projects: [
          { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', templateId: 'ugc_ad' },
          { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', templateId: 'extend' },
        ],
      }),
    })))

    render(<PowerStudioExtendEntry />)

    expect(await screen.findByText('Opening your Extend project…')).toBeInTheDocument()
    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith('/dashboard/power-studio/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb')
    })
  })

  it('creates an Extend project when none is saved yet', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        return {
          ok: true,
          json: async () => ({ project: { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' } }),
        }
      }
      return { ok: true, json: async () => ({ projects: [] }) }
    }))

    render(<PowerStudioExtendEntry />)

    await waitFor(() => {
      expect(replace).toHaveBeenCalledWith('/dashboard/power-studio/cccccccc-cccc-4ccc-8ccc-cccccccccccc')
    })
    const fetchMock = vi.mocked(fetch)
    const post = fetchMock.mock.calls.find(call => (call[1] as RequestInit | undefined)?.method === 'POST')
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toMatchObject({
      templateId: 'extend',
      name: 'Extend +5',
    })
  })
})
