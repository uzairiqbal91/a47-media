import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultCreatorVideoSocialDraft, type CreatorVideoSocialDraftInput, type CreatorVideoSocialPost } from '@/lib/social/creator-video-contract'
import { CreatorVideoPostDialog } from './CreatorVideoPostDialog'
import type { VideoPreviewItem } from './VideoPreviewDialog'

const mocks = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), copy: vi.fn(), toast: vi.fn(),
  accounts: { connections: { instagram: { connected: true, platform_username: 'creator' }, tiktok: { connected: true, platform_username: 'creator' }, youtube: { connected: false, platform_username: null as string | null } }, reconnect: {} as Record<string, boolean>, loading: false, error: null as string | null },
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }))
vi.mock('sonner', () => ({ toast: { success: mocks.toast } }))
vi.mock('@/lib/downloads', () => ({ downloadFile: vi.fn() }))
vi.mock('@/hooks/use-social-connections', () => ({ useSocialConnections: () => ({ ...mocks.accounts, refresh: mocks.refresh, isConnected: (platform: string) => mocks.accounts.connections[platform as keyof typeof mocks.accounts.connections]?.connected ?? false, needsReconnect: (platform: string) => Boolean(mocks.accounts.reconnect[platform]) }) }))

const item: VideoPreviewItem = { key: 'video:video-1', id: 'video-1', type: 'video', title: 'Ocean passage', createdAt: '2026-10-09T00:00:00Z', status: 'completed', refunded: false, isFavorite: false, mediaUrl: 'https://media.example/video.mp4', durationSeconds: 8, prompt: 'Ocean', model: 'seedance-2-0' }
const draft = (): CreatorVideoSocialDraftInput => ({ ...defaultCreatorVideoSocialDraft(item.title), caption: 'A quiet moment #ocean', platforms: ['instagram', 'tiktok'] })
const post = (platform: 'instagram' | 'tiktok', status: CreatorVideoSocialPost['status']): CreatorVideoSocialPost => ({ generation_id: item.id, platform, attempt_id: `attempt-${platform}`, status, url: status === 'completed' ? `https://${platform}.com/post` : null, error_message: status === 'failed' ? 'Connection expired' : null, submitted_at: '2026-10-09T00:00:00Z', updated_at: '2026-10-09T00:00:00Z' })
function response(body: unknown, status = 200) { return Promise.resolve({ ok: status < 400, json: async () => body } as Response) }
function metadata() {
  const video = screen.getByLabelText('Preview Ocean passage') as HTMLVideoElement
  Object.defineProperties(video, { videoWidth: { configurable: true, value: 540 }, videoHeight: { configurable: true, value: 960 }, duration: { configurable: true, value: 8 } })
  fireEvent.loadedMetadata(video)
}
let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  mocks.push.mockReset(); mocks.refresh.mockReset(); mocks.toast.mockReset()
  mocks.accounts.connections.instagram.connected = true; mocks.accounts.connections.tiktok.connected = true
  mocks.accounts.connections.youtube.connected = false; mocks.accounts.connections.youtube.platform_username = null
  mocks.accounts.reconnect = {}; mocks.accounts.loading = false; mocks.accounts.error = null
  window.history.replaceState({}, '', '/dashboard/library')
  fetchMock = vi.fn(() => response({ draft: draft(), posts: [], mediaUrl: item.mediaUrl, verticalUrl: null, coverUrl: null }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('Creator video posting journey', () => {
  it('restores the server draft after OAuth without submitting and clears its reopen query', async () => {
    window.history.replaceState({}, '', '/dashboard/library?postVideo=video-1')
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    expect(await screen.findByLabelText('Caption')).toHaveValue('A quiet moment #ocean')
    expect(window.location.search).toBe('')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1]?.method).toBeUndefined()
    expect(screen.queryByText(/copy link|share link/i)).not.toBeInTheDocument()
  })

  it('persists caption, cover and settings before returning to the library', async () => {
    const saved = { ...draft(), caption: 'Ready for review', cover_seconds: 2.5 }
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => response({ draft: init?.method === 'PATCH' ? saved : draft(), posts: [], mediaUrl: item.mediaUrl, verticalUrl: null, coverUrl: null }))
    const user = userEvent.setup()
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    const caption = await screen.findByLabelText('Caption'); await user.clear(caption); await user.type(caption, saved.caption)
    fireEvent.change(screen.getByLabelText('Frame time (seconds)'), { target: { value: '2.5' } })
    await user.click(screen.getByRole('button', { name: 'Save to drafts' }))
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/dashboard/library'))
    const patch = fetchMock.mock.calls.find(call => call[1]?.method === 'PATCH')
    const payload = JSON.parse(patch![1].body)
    expect(payload.draft).toMatchObject({ caption: saved.caption, cover_seconds: 2.5, platforms: ['instagram', 'tiktok'], settings: draft().settings })
    expect(Object.keys(payload.draft).sort()).toEqual(Object.keys(draft()).sort())
  })

  it('requires real vertical media, connected accounts and selected caption limits', async () => {
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    const caption = await screen.findByLabelText('Caption')
    expect(screen.getByRole('button', { name: 'Post now' })).toBeDisabled()
    metadata()
    expect(screen.getByRole('button', { name: 'Post now' })).toBeEnabled()
    fireEvent.change(caption, { target: { value: 'x'.repeat(2300) } })
    expect(screen.getByRole('button', { name: 'Post now' })).toBeDisabled()
    fireEvent.change(caption, { target: { value: 'Ready' } })
    expect(screen.getByRole('button', { name: 'Post now' })).toBeEnabled()
    expect(screen.getByRole('checkbox', { name: 'YouTube Shorts' })).toBeDisabled()
  })

  it('preserves a saved draft when an account disconnects and prevents submitting it', async () => {
    mocks.accounts.connections.tiktok.connected = false
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    expect(await screen.findByLabelText('Caption')).toHaveValue(draft().caption)
    metadata()
    expect(screen.getByRole('checkbox', { name: 'TikTok' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'TikTok' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Post now' })).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: 'TikTok' }))
    expect(screen.getByRole('button', { name: 'Post now' })).toBeEnabled()
  })

  it('retries only failed channels, excluding a completed destination', async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => response({ draft: draft(), posts: [post('instagram', 'completed'), post('tiktok', init?.method === 'POST' ? 'uploading' : 'failed')], mediaUrl: item.mediaUrl, verticalUrl: null, coverUrl: null }))
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    await screen.findByLabelText('Caption'); metadata()
    fireEvent.click(screen.getByRole('button', { name: 'Retry failed channels' }))
    await screen.findByRole('heading', { name: 'Getting it out there' })
    const submission = fetchMock.mock.calls.find(call => call[1]?.method === 'POST')
    expect(JSON.parse(submission![1].body).platforms).toEqual(['tiktok'])
    expect(screen.queryByRole('heading', { name: 'Your video is live' })).not.toBeInTheDocument()
  })

  it('shows live only after persisted posting status is confirmed', async () => {
    vi.useFakeTimers()
    let confirmed = false
    fetchMock.mockImplementation(() => response({ draft: draft(), posts: [post('instagram', confirmed ? 'completed' : 'uploading'), post('tiktok', confirmed ? 'completed' : 'uploading')], mediaUrl: item.mediaUrl, verticalUrl: null, coverUrl: null }))
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    expect(screen.getByRole('heading', { name: 'Getting it out there' })).toBeInTheDocument()
    confirmed = true
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(screen.getByRole('heading', { name: 'Your video is live' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View instagram post' })).toHaveAttribute('href', 'https://instagram.com/post')
  })

  it('does not let an authorization failure overwrite the inaccessible draft', async () => {
    fetchMock.mockImplementation(() => response({ error: 'Unauthorized' }, 401))
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Unauthorized')
    expect(screen.queryByLabelText('Caption')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save to drafts' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Post now' })).toBeDisabled()
  })

  it('saves the edited draft before initiating OAuth and surfaces connection errors', async () => {
    window.history.replaceState({}, '', '/dashboard/ai-videos?mode=video')
    let resolveSave: ((value: Response) => void) | undefined
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') return new Promise<Response>(resolve => { resolveSave = resolve })
      if (url === '/api/social/connect') return response({ error: 'Connection is unavailable' }, 503)
      return response({ draft: draft(), posts: [], mediaUrl: item.mediaUrl })
    })
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    fireEvent.change(await screen.findByLabelText('Caption'), { target: { value: 'Caption before connecting' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(fetchMock.mock.calls.some(call => call[0] === '/api/social/connect')).toBe(false)
    const patch = fetchMock.mock.calls.find(call => call[1]?.method === 'PATCH')
    expect(JSON.parse(patch![1].body).draft.caption).toBe('Caption before connecting')
    await act(async () => { resolveSave?.(await response({ draft: { ...draft(), caption: 'Caption before connecting' }, posts: [] })) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Connection is unavailable')
    const connectCall = fetchMock.mock.calls.find(call => call[0] === '/api/social/connect')
    expect(JSON.parse(connectCall![1].body)).toEqual({ platform: 'youtube', returnTo: '/dashboard/library?postVideo=video-1' })
    expect(fetchMock.mock.calls.filter(call => call[1]?.method === 'POST')).toHaveLength(1)
  })

  it('keeps posting indeterminate after an observation error and preserves the current caption', async () => {
    vi.useFakeTimers()
    let polls = 0
    fetchMock.mockImplementation(() => {
      polls++
      if (polls === 2) return response({ error: 'Observation unavailable' }, 503)
      return response({ draft: { ...draft(), caption: polls > 2 ? 'Older caption returned by status check' : draft().caption }, posts: [post('instagram', polls > 2 ? 'failed' : 'uploading')], mediaUrl: item.mediaUrl })
    })
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    await act(async () => { await Promise.resolve(); await Promise.resolve() })
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(screen.getByText(/could not check the latest posting status/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Getting it out there' })).toBeInTheDocument()
    expect(screen.queryByLabelText('Caption')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry failed channels' })).not.toBeInTheDocument()
    await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
    expect(screen.queryByText(/could not check the latest posting status/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Caption')).toHaveValue(draft().caption)
  })

  it('keeps publication disabled while account loading is in progress', async () => {
    mocks.accounts.loading = true
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    await screen.findByLabelText('Caption'); metadata()
    expect(screen.getByText('Loading accounts…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Post now' })).toBeDisabled()
  })

  it('gives a crop-first draft the video title for YouTube without counting it as an unsaved change', async () => {
    const cropFirst = { ...defaultCreatorVideoSocialDraft(), vertical_path: 'owner/video-1-social-vertical.mp4' }
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => response({ draft: init?.method === 'PATCH' ? JSON.parse(init.body as string).draft : cropFirst, posts: [], mediaUrl: item.mediaUrl }))
    const onOpenChange = vi.fn()
    render(<CreatorVideoPostDialog open item={item} onOpenChange={onOpenChange} />)
    await screen.findByLabelText('Caption')
    fireEvent.click(screen.getByRole('button', { name: 'Close post' }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(fetchMock.mock.calls.some(call => call[1]?.method === 'PATCH')).toBe(false)
    onOpenChange.mockClear()
    const view = render(<CreatorVideoPostDialog open item={item} onOpenChange={onOpenChange} />)
    await view.findAllByLabelText('Caption')
    fireEvent.click(view.getAllByRole('button', { name: 'Save to drafts' }).at(-1)!)
    await waitFor(() => expect(fetchMock.mock.calls.some(call => call[1]?.method === 'PATCH')).toBe(true))
    const patch = fetchMock.mock.calls.find(call => call[1]?.method === 'PATCH')
    expect(JSON.parse(patch![1].body).draft.settings.youtube.title).toBe('Ocean passage')
  })

  it('saves changes on close and restores them when the journey is reopened', async () => {
    let saved = draft()
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') saved = { ...saved, ...JSON.parse(init.body as string).draft }
      return response({ draft: saved, posts: [], mediaUrl: item.mediaUrl })
    })
    const onOpenChange = vi.fn()
    const view = render(<CreatorVideoPostDialog open item={item} onOpenChange={onOpenChange} />)
    fireEvent.change(await screen.findByLabelText('Caption'), { target: { value: 'Keep this caption when I close' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close post' }))
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
    expect(saved.caption).toBe('Keep this caption when I close')
    view.rerender(<CreatorVideoPostDialog open={false} item={item} onOpenChange={onOpenChange} />)
    view.rerender(<CreatorVideoPostDialog open item={item} onOpenChange={onOpenChange} />)
    expect(await screen.findByLabelText('Caption')).toHaveValue('Keep this caption when I close')
  })

  it('keeps the edited journey open when saving on close fails', async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => init?.method === 'PATCH' ? response({ error: 'Network unavailable' }, 503) : response({ draft: draft(), posts: [], mediaUrl: item.mediaUrl }))
    const onOpenChange = vi.fn()
    render(<CreatorVideoPostDialog open item={item} onOpenChange={onOpenChange} />)
    fireEvent.change(await screen.findByLabelText('Caption'), { target: { value: 'Unsaved caption' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close post' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your changes. Please retry closing.')
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Caption')).toHaveValue('Unsaved caption')
  })

  it('focuses the close control and closes the journey using Escape', async () => {
    const onOpenChange = vi.fn()
    const user = userEvent.setup()
    render(<CreatorVideoPostDialog open item={item} onOpenChange={onOpenChange} />)
    await screen.findByLabelText('Caption')
    expect(screen.getByRole('button', { name: 'Close post' })).toHaveFocus()
    await user.keyboard('{Escape}')
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('offers Reconnect when a YouTube account we still mark connected is missing at the provider', async () => {
    mocks.accounts.connections.youtube = { connected: true, platform_username: null }
    mocks.accounts.reconnect.youtube = true
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    await screen.findByLabelText('Caption')
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeInTheDocument()
    expect(screen.queryByText('Connected account')).not.toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'YouTube Shorts' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Connect' })).not.toBeInTheDocument()
  })

  it('allows an account observation error to reload without enabling publication', async () => {
    mocks.accounts.error = 'Could not load connected accounts. Try again.'
    render(<CreatorVideoPostDialog open item={item} onOpenChange={vi.fn()} />)
    await screen.findByLabelText('Caption'); metadata()
    expect(screen.getByRole('button', { name: 'Post now' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Reload accounts' }))
    expect(mocks.refresh).toHaveBeenCalledOnce()
  })
})
