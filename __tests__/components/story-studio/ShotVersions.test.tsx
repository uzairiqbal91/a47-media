/**
 * <ShotVersions> — side-by-side render comparison (gap A).
 *
 * Pins that every completed render of a shot is shown as its own inline video
 * player in a grid (compare old vs new), the current one is badged, and the
 * others offer "Use". Fetches variants lazily, so fetch is stubbed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { ShotVersions } from '@/components/story-studio/ShotVersions'

const PAYLOAD = {
  currentGenerationId: 'gen-1',
  variants: [
    { id: 'gen-1', model: 'seedance-2-0', video_url: 'https://x/v1.mp4', created_at: '2026-01-01' },
    { id: 'gen-2', model: 'happyhorse-1.0-r2v', video_url: 'https://x/v2.mp4', created_at: '2026-01-02' },
  ],
}

function stubFetch(payload: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => payload })))
}

describe('<ShotVersions> — side-by-side comparison', () => {
  beforeEach(() => stubFetch(PAYLOAD))
  afterEach(() => vi.unstubAllGlobals())

  it('renders one inline video per version, side by side in a grid', async () => {
    const { container } = render(<ShotVersions shotId="shot-1" aspectRatio="9:16" />)
    await waitFor(() => expect(container.querySelectorAll('video').length).toBe(2))
    expect(Array.from(container.querySelectorAll('video')).map(v => v.getAttribute('src')))
      .toEqual(['https://x/v1.mp4', 'https://x/v2.mp4'])
    expect(container.querySelector('.grid-cols-2')).not.toBeNull()
  })

  it('badges the current version and offers Use on the others only', async () => {
    render(<ShotVersions shotId="shot-1" aspectRatio="9:16" />)
    expect(await screen.findByText('current')).toBeInTheDocument()
    const useButtons = await screen.findAllByRole('button', { name: 'Use' })
    expect(useButtons).toHaveLength(1) // gen-1 is current → no Use; gen-2 → one Use
  })

  it('hides entirely when there are fewer than 2 versions', async () => {
    stubFetch({ currentGenerationId: 'gen-1', variants: [PAYLOAD.variants[0]] })
    const { container } = render(<ShotVersions shotId="shot-2" aspectRatio="9:16" />)
    // let the fetch + state settle, then confirm nothing rendered
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled())
    expect(container.querySelector('video')).toBeNull()
    expect(container.querySelector('.grid-cols-2')).toBeNull()
  })
})
