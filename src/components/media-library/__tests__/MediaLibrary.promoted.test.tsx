/**
 * ENG-1351: a 1080p (or extended / upscaled) video started from the Library preview joins the list
 * at once, so the live-status check watches it. Before, the Library never heard about the new row,
 * and on staging, where no queue cron runs, that row was never sent to the provider.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/shared/VideoPreviewDialog', () => ({
  VideoPreviewDialog: (props: { open: boolean; item: { title: string }; onPromoted?: (id: string) => void }) => props.open
    // Like the real dialog: a rejected onPromoted shows up as a failed start.
    ? <div role="dialog" aria-label={props.item.title}><button onClick={() => { Promise.resolve(props.onPromoted?.(FINAL_ID)).catch(() => { document.body.dataset.startFailed = 'true' }) }}>Make this 1080p</button></div>
    : null,
}))

import { MediaLibrary } from '../MediaLibrary'

const FINAL_ID = '33333333-3333-4333-8333-333333333333'
const PREVIEW: MediaLibraryItem = {
  key: 'video:22222222-2222-4222-8222-222222222222', id: '22222222-2222-4222-8222-222222222222', type: 'video', title: 'Ocean passage',
  prompt: 'A sea turtle swims through a reef', createdAt: new Date().toISOString(), status: 'completed', refunded: false, isFavorite: false,
  mediaUrl: 'https://media.example/video.mp4', durationSeconds: 5, model: 'seedance-2-5', seedanceDraftRole: 'preview',
  videoOptions: { ratio: '9:16', duration: 5, resolution: '480p' },
}
const FINAL_ROW = {
  id: FINAL_ID, prompt: PREVIEW.prompt, model: 'seedance-2-5', status: 'pending', video_url: null, created_at: new Date().toISOString(),
  options: { ratio: '9:16', duration: 5, resolution: '1080p' }, seedance_draft_role: 'final', parent_video_id: PREVIEW.id,
}

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } })

describe('Library: video started from the preview', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes(`/api/v1/ai-videos/${FINAL_ID}`)) return json(FINAL_ROW)
      return json({ items: [PREVIEW], nextCursor: null })
    }))
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); delete document.body.dataset.startFailed })

  it('adds the new 1080p row to the list so its status is watched', async () => {
    const user = userEvent.setup()
    render(<MediaLibrary />)
    await user.click(await screen.findByRole('button', { name: `Open video: ${PREVIEW.title}` }))
    await user.click(screen.getByRole('button', { name: 'Make this 1080p' }))

    const added = await screen.findByRole('button', { name: `Open video: ${FINAL_ROW.prompt}` })
    expect(added).toHaveAttribute('data-media-key', `video:${FINAL_ID}`)
    expect(screen.getAllByRole('button', { name: /^Open video: / })[0]).toBe(added)
    // The live-status check asks the status route about the pending row; that read is what sends it on staging.
    expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes(`/api/v1/ai-videos/${FINAL_ID}`))).toBe(true)
  })

  it('does not report a failed start when reading the new row fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes(`/api/v1/ai-videos/${FINAL_ID}`)) throw new TypeError('Failed to fetch')
      return json({ items: [PREVIEW], nextCursor: null })
    })
    const user = userEvent.setup()
    render(<MediaLibrary />)
    await user.click(await screen.findByRole('button', { name: `Open video: ${PREVIEW.title}` }))
    await user.click(screen.getByRole('button', { name: 'Make this 1080p' }))

    await vi.waitFor(() => expect(consoleError).toHaveBeenCalled())
    expect(document.body.dataset.startFailed).toBeUndefined()
    expect(screen.queryByRole('button', { name: `Open video: ${FINAL_ROW.prompt}` })).toBeNull()
  })

  it('leaves the new row out of a search it does not match', async () => {
    const user = userEvent.setup()
    render(<MediaLibrary />)
    await user.type(await screen.findByRole('searchbox', { name: 'Search creations' }), 'Ocean')
    // The search applies after its debounce; wait for the filtered page before starting the 1080p.
    await vi.waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => /[?&]q(uery)?=Ocean/.test(String(input)))).toBe(true))
    await user.click(await screen.findByRole('button', { name: `Open video: ${PREVIEW.title}` }))
    await user.click(screen.getByRole('button', { name: 'Make this 1080p' }))

    await vi.waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).endsWith(`/api/v1/ai-videos/${FINAL_ID}`))).toBe(true))
    expect(screen.queryByRole('button', { name: `Open video: ${FINAL_ROW.prompt}` })).toBeNull()
    expect(screen.getAllByRole('button', { name: /^Open video: / })).toHaveLength(1)
  })
})
