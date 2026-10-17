import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import { MediaLibrary } from '../MediaLibrary'
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/shared/VideoPreviewDialog', () => ({ VideoPreviewDialog: (props: { open: boolean; item: { title: string }; initialPostOpen: boolean; onOpenChange: (open: boolean) => void }) => props.open ? <div role="dialog" aria-label={props.item.title}><span>{props.initialPostOpen ? 'Restored composer' : 'Video preview'}</span><button onClick={() => props.onOpenChange(false)}>Close video</button></div> : null }))
const firstId = '11111111-1111-4111-8111-111111111111'
const secondId = '22222222-2222-4222-8222-222222222222'
const item = (id: string, title: string): MediaLibraryItem => ({ id, key: `video:${id}`, type: 'video', title, prompt: title,
  createdAt: new Date().toISOString(), status: 'completed', refunded: false, isFavorite: false, mediaUrl: 'https://signed.test/video',
  durationSeconds: 8, model: 'seedance-2-0', socialEligible: true, social: { hasDraft: true, posts: [{ platform: 'instagram', status: 'uploading', url: null }] } })
const response = (value: unknown) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
const summary = () => ({ draft: {}, posts: [{ platform: 'instagram', status: 'completed', url: 'https://instagram.com/reel/post' }] })
const source = (fields: Record<string, unknown> = {}) => ({ id: secondId, publisher_id: 'owner', client_workspace_id: null, status: 'completed', prompt: 'Returned video', video_url: 'https://signed.test/video', created_at: new Date().toISOString(), ...fields })
beforeEach(() => { vi.stubEnv('NEXT_PUBLIC_CREATOR_SOCIAL_POSTING', 'true'); vi.stubGlobal('fetch', vi.fn()); vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); window.history.replaceState({}, '', '/dashboard/library') })
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); window.history.replaceState({}, '', '/'); vi.restoreAllMocks() })
describe('creator social library integration', () => {
  it('preserves paginated cards and cursor while independently refreshing two posting summaries', async () => {
    let finishFirst!: (value: Response) => void
    let finishSecond!: (value: Response) => void
    const fetcher = vi.mocked(fetch).mockImplementation((input) => {
      const url = String(input)
      if (url.startsWith('/api/media-library?')) return Promise.resolve(response({ items: [item(secondId, 'Second page')], nextCursor: 'page-three' }))
      return new Promise<Response>(resolve => { if (url.includes(firstId)) finishFirst = resolve; else finishSecond = resolve })
    })
    render(<MediaLibrary newDirection initialItems={[item(firstId, 'First page')]} initialNextCursor="page-two" />)
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByRole('button', { name: 'Open video: Second page' })
    act(() => {
      window.dispatchEvent(new CustomEvent('creator-video-social-updated', { detail: { generationId: firstId } }))
      window.dispatchEvent(new CustomEvent('creator-video-social-updated', { detail: { generationId: secondId } }))
    })
    await waitFor(() => expect(fetcher.mock.calls.filter(call => String(call[0]).endsWith('/social'))).toHaveLength(2))
    const secondSignal = fetcher.mock.calls.find(call => String(call[0]).includes(secondId))?.[1]?.signal
    await act(async () => finishFirst(response(summary())))
    expect(secondSignal?.aborted).toBe(false)
    await act(async () => finishSecond(response(summary())))
    // ENG-1312: posting status is the last part of each card's detail line ("… · Posted"), in grid and list.
    expect(screen.getAllByText(/(^|· )Posted$/, { selector: 'span' })).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Open video: First page' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open video: Second page' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('cursor=page-three'), expect.anything()))
  })
  it('restores an owned off-page video after OAuth and removes the return marker on close', async () => {
    window.history.replaceState({}, '', `/dashboard/library?postVideo=${secondId}`)
    const fetcher = vi.mocked(fetch).mockImplementation(input => Promise.resolve(response(String(input).endsWith('/social') ? summary() : source())))
    render(<MediaLibrary newDirection initialItems={[item(firstId, 'First page')]} />)
    expect(await screen.findByRole('dialog', { name: 'Returned video' })).toBeInTheDocument()
    expect(screen.getByText('Restored composer')).toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledWith(`/api/ai-videos/${secondId}`, expect.anything())
    fireEvent.click(screen.getByRole('button', { name: 'Close video' }))
    expect(window.location.search).toBe('')
    act(() => window.dispatchEvent(new CustomEvent('creator-video-social-updated', { detail: { generationId: secondId } })))
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(`/api/ai-videos/${secondId}/social`, expect.anything()))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
  it('keeps OAuth restoration and status filters disabled before rollout', () => {
    vi.stubEnv('NEXT_PUBLIC_CREATOR_SOCIAL_POSTING', 'false')
    window.history.replaceState({}, '', `/dashboard/library?postVideo=${secondId}`)
    render(<MediaLibrary newDirection initialItems={[item(firstId, 'First page')]} />)
    expect(fetch).not.toHaveBeenCalled(); expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Posted' })).not.toBeInTheDocument()
  })
  it('does not open client-workspace media or an unfinished video from an OAuth marker', async () => {
    window.history.replaceState({}, '', `/dashboard/library?postVideo=${secondId}`)
    vi.mocked(fetch).mockResolvedValue(response(source({ client_workspace_id: 'workspace' })))
    render(<MediaLibrary newDirection initialItems={[]} />)
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce())
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
  it('sends the selected social filter and removes a card when a refresh no longer matches it', async () => {
    const fetcher = vi.mocked(fetch).mockImplementation(input => Promise.resolve(response(String(input).endsWith('/social')
      ? { draft: null, posts: [] } : { items: [{ ...item(firstId, 'Posted video'), social: { hasDraft: true, posts: summary().posts } }], nextCursor: null })))
    render(<MediaLibrary newDirection initialItems={[]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Posted' }))
    await screen.findByRole('button', { name: 'Open video: Posted video' })
    expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('social=posted'), expect.anything())
    act(() => window.dispatchEvent(new CustomEvent('creator-video-social-updated', { detail: { generationId: firstId } })))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Open video: Posted video' })).not.toBeInTheDocument())
  })
})
