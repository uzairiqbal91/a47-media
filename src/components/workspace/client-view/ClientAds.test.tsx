import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ClientAds } from './ClientAds'
import type { BrandAd, BrandImage } from '@/lib/workspace/brand-ads'

const WS = 'ws-1'
const ad = (over: Partial<BrandAd> = {}): BrandAd => ({
  id: 'ad-1', createdAt: '2026-11-15T10:00:00Z', durationSec: 15,
  playUrl: 'https://signed/ad.mp4', downloadUrl: 'https://signed/ad.mp4?download', check: null,
  captionNote: null, postable: true, ...over,
})

const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ posts: [] }) })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe('ClientAds (ENG-2116)', () => {
  it('says how to make one when the brand has no ads', () => {
    render(<ClientAds workspaceId={WS} ads={[]} canPost connectedPlatforms={[]} />)
    expect(screen.getByText(/No ads yet\. Ask A47 in Claude or ChatGPT/)).toBeInTheDocument()
  })

  it('shows each ad with a player, download and its check', () => {
    render(<ClientAds workspaceId={WS} ads={[ad({ check: { passed: false, text: 'offer: say the price' } })]} canPost={false} connectedPlatforms={[]} />)
    expect(document.querySelector('video')?.getAttribute('src')).toBe('https://signed/ad.mp4')
    expect(screen.getByRole('link', { name: /Download/ })).toHaveAttribute('href', 'https://signed/ad.mp4?download')
    expect(screen.getByText('Ad check: needs fixes')).toBeInTheDocument()
    expect(screen.getByText('offer: say the price')).toBeInTheDocument()
  })

  it('no posting when posting is off, and none while captions are still being added', () => {
    render(<ClientAds workspaceId={WS} ads={[ad()]} canPost={false} connectedPlatforms={['instagram']} />)
    expect(screen.queryByRole('button', { name: /Post/ })).not.toBeInTheDocument()
  })

  it('an ad still being captioned says so and cannot be posted yet', () => {
    render(<ClientAds workspaceId={WS} ads={[ad({ captionNote: 'Captions are still being added.', postable: false })]} canPost connectedPlatforms={['instagram']} />)
    expect(screen.getByText('Captions are still being added.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Post this ad/ })).not.toBeInTheDocument()
  })

  it('loads nothing until Post this ad is opened, then points to Channels with no account', async () => {
    const user = userEvent.setup()
    render(<ClientAds workspaceId={WS} ads={[ad()]} canPost connectedPlatforms={['facebook']} />)
    expect(fetchMock).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /Post this ad/ }))
    expect(await screen.findByRole('link', { name: 'Channels' })).toHaveAttribute('href', `/w/${WS}/channels`)
  })

  it('posts the caption to the chosen brand account through the brand ads route', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ posts: [] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ posts: [{ platform: 'instagram', attempt_id: 'a1', status: 'uploading', url: null, error_message: null }] }) })
    const user = userEvent.setup()
    render(<ClientAds workspaceId={WS} ads={[ad()]} canPost connectedPlatforms={['instagram']} />)
    await user.click(screen.getByRole('button', { name: /Post this ad/ }))
    const post = screen.getByRole('button', { name: /^Post$/ })
    expect(post).toBeDisabled()
    await user.click(screen.getByRole('checkbox', { name: /Instagram/ }))
    await user.type(screen.getByRole('textbox', { name: 'Caption' }), 'New runners are here')
    await user.click(post)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const [url, init] = fetchMock.mock.calls[1]
    expect(url).toBe(`/api/w/${WS}/ads/ad-1/social`)
    expect(init.method).toBe('POST')
    const body = JSON.parse(init.body)
    expect(body.platforms).toEqual(['instagram'])
    expect(body.draft).toMatchObject({ caption: 'New runners are here', platforms: ['instagram'], cover_path: null, vertical_path: null })
    expect(await screen.findByText(/Posting…/)).toBeInTheDocument()
  })

  it('YouTube needs a title before Post is enabled', async () => {
    const user = userEvent.setup()
    render(<ClientAds workspaceId={WS} ads={[ad()]} canPost connectedPlatforms={['youtube']} />)
    await user.click(screen.getByRole('button', { name: /Post this ad/ }))
    await user.click(screen.getByRole('checkbox', { name: /YouTube/ }))
    await user.type(screen.getByRole('textbox', { name: 'Caption' }), 'Caption')
    expect(screen.getByRole('button', { name: /^Post$/ })).toBeDisabled()
    await user.type(screen.getByRole('textbox', { name: 'YouTube title' }), 'Runners')
    expect(screen.getByRole('button', { name: /^Post$/ })).toBeEnabled()
  })

  it('TikTok starts as only me; the person chooses to post publicly', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ posts: [] }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ posts: [] }) })
    const user = userEvent.setup()
    render(<ClientAds workspaceId={WS} ads={[ad()]} canPost connectedPlatforms={['tiktok']} />)
    await user.click(screen.getByRole('button', { name: /Post this ad/ }))
    await user.click(screen.getByRole('checkbox', { name: /TikTok/ }))
    expect(screen.getByRole('checkbox', { name: /Post publicly on TikTok/ })).not.toBeChecked()
    await user.type(screen.getByRole('textbox', { name: 'Caption' }), 'Caption')
    await user.click(screen.getByRole('button', { name: /^Post$/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).draft.settings.tiktok.privacy).toBe('SELF_ONLY')
  })
})

describe('ClientAds saved post (ENG-2328)', () => {
  const saved = {
    caption: 'Saved by the automation', platforms: ['instagram'], cover_seconds: 3, cover_path: 'pub/uploads/cover.png', vertical_path: 'pub/ad-1-social-vertical.mp4',
    settings: {
      youtube: { title: 'Saved title', privacy: 'unlisted' },
      tiktok: { privacy: 'PUBLIC_TO_EVERYONE', is_ai_generated: true, allow_comment: true, allow_duet: false, allow_stitch: false },
    },
  }
  const reply = (body: unknown) => ({ ok: true, json: async () => body })
  const open = async (platforms: string[]) => {
    const user = userEvent.setup()
    render(<ClientAds workspaceId={WS} ads={[ad()]} canPost connectedPlatforms={platforms} />)
    await user.click(screen.getByRole('button', { name: /Post this ad/ }))
    return user
  }
  const posted = () => JSON.parse(fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')![1].body)

  it('opens with the saved caption and posts it, without the saved cover, crop or privacy', async () => {
    fetchMock.mockResolvedValue(reply({ posts: [], draft: saved }))
    const user = await open(['instagram', 'youtube', 'tiktok'])
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Caption' })).toHaveValue('Saved by the automation'))
    for (const name of [/Instagram/, /YouTube/, /TikTok/]) await user.click(screen.getByRole('checkbox', { name }))
    expect(screen.getByRole('textbox', { name: 'YouTube title' })).toHaveValue('Saved title')
    await user.click(screen.getByRole('button', { name: /^Post$/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    // The server refuses a brand ad with a cover or crop, and this page has no control for the rest.
    expect(posted().draft).toMatchObject({
      caption: 'Saved by the automation', cover_seconds: 0, cover_path: null, vertical_path: null,
      settings: { youtube: { title: 'Saved title', privacy: 'public' }, tiktok: { privacy: 'SELF_ONLY' } },
    })
  })

  it('posts the words the person changed', async () => {
    fetchMock.mockResolvedValue(reply({ posts: [], draft: saved }))
    const user = await open(['instagram'])
    const caption = screen.getByRole('textbox', { name: 'Caption' })
    await waitFor(() => expect(caption).toHaveValue('Saved by the automation'))
    await user.clear(caption)
    await user.type(caption, 'My words')
    await user.click(screen.getByRole('checkbox', { name: /Instagram/ }))
    await user.click(screen.getByRole('button', { name: /^Post$/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(posted().draft.caption).toBe('My words')
  })

  it('keeps words typed before the saved caption loads', async () => {
    let load: (value: unknown) => void = () => {}
    fetchMock.mockReturnValueOnce(new Promise((resolve) => { load = resolve }))
    const user = await open(['instagram', 'youtube'])
    const caption = screen.getByRole('textbox', { name: 'Caption' })
    await user.type(caption, 'Typed first')
    await user.click(screen.getByRole('checkbox', { name: /YouTube/ }))
    load(reply({ posts: [], draft: saved }))
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'YouTube title' })).toHaveValue('Saved title'))
    expect(caption).toHaveValue('Typed first')
  })

  it('a cleared box stays empty while a post is being checked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      fetchMock.mockResolvedValue(reply({ posts: [{ platform: 'tiktok', attempt_id: 'a1', status: 'uploading', url: null, error_message: null }], draft: saved }))
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      render(<ClientAds workspaceId={WS} ads={[ad()]} canPost connectedPlatforms={['instagram', 'tiktok']} />)
      await user.click(screen.getByRole('button', { name: /Post this ad/ }))
      const caption = screen.getByRole('textbox', { name: 'Caption' })
      await waitFor(() => expect(caption).toHaveValue('Saved by the automation'))
      await user.clear(caption)
      const calls = fetchMock.mock.calls.length
      await vi.advanceTimersByTimeAsync(5100)
      expect(fetchMock.mock.calls.length).toBeGreaterThan(calls)
      expect(caption).toHaveValue('')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('ClientAds pictures (ENG-2202)', () => {
  const picture: BrandImage = {
    id: 'img-1', createdAt: '2026-11-23T10:00:00Z', prompt: 'A bottle on a desk',
    viewUrl: 'https://signed/img.webp', downloadUrl: 'https://signed/img.webp?download', postable: true,
  }

  it('shows the brand\'s pictures with a download link; no Post while posting is off', () => {
    render(<ClientAds workspaceId={WS} ads={[]} images={[picture]} canPost={false} connectedPlatforms={['instagram']} />)
    expect(screen.getByRole('heading', { name: 'Pictures' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'A bottle on a desk' })).toHaveAttribute('src', 'https://signed/img.webp')
    expect(screen.getByRole('link', { name: /Download/ })).toHaveAttribute('href', 'https://signed/img.webp?download')
    expect(screen.queryByText(/No ads yet/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Post/ })).not.toBeInTheDocument()
  })

  it('posts a picture to Instagram through the brand pictures route, and shows it posting, then posted', async () => {
    fetchMock
      .mockResolvedValueOnce({ ok: true, json: async () => ({ posts: [], caption: '' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ posts: [{ platform: 'instagram', attempt_id: 'a1', status: 'uploading', url: null, error_message: null }], refused: [] }) })
    const user = userEvent.setup()
    render(<ClientAds workspaceId={WS} ads={[]} images={[picture]} canPost connectedPlatforms={['instagram', 'youtube']} />)
    await user.click(screen.getByRole('button', { name: /Post this picture/ }))
    // YouTube takes no pictures, so it is not offered.
    expect(screen.queryByRole('checkbox', { name: /YouTube/ })).not.toBeInTheDocument()
    await user.click(await screen.findByRole('checkbox', { name: /Instagram/ }))
    await user.type(screen.getByRole('textbox', { name: /Caption/ }), 'Cold for 24 hours')
    await user.click(screen.getByRole('button', { name: /^Post$/ }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    const [url, init] = fetchMock.mock.calls[1]!
    expect(url).toBe(`/api/w/${WS}/images/img-1/social`)
    expect(JSON.parse(init.body)).toEqual({ caption: 'Cold for 24 hours', platforms: ['instagram'], tiktokPublic: false })
    expect(await screen.findByText(/Posting…/)).toBeInTheDocument()
  })

  it('shows a posted picture\'s link, and a failed one with its reason', async () => {
    fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ posts: [
      { platform: 'instagram', attempt_id: 'a1', status: 'completed', url: 'https://instagram.com/p/1', error_message: null },
      { platform: 'tiktok', attempt_id: 'a2', status: 'failed', url: null, error_message: 'TikTok refused the photo.' },
    ], caption: 'Kept caption' }) })
    const user = userEvent.setup()
    render(<ClientAds workspaceId={WS} ads={[]} images={[picture]} canPost connectedPlatforms={['instagram', 'tiktok']} />)
    await user.click(screen.getByRole('button', { name: /Post this picture/ }))
    expect(await screen.findByRole('link', { name: 'View on Instagram' })).toHaveAttribute('href', 'https://instagram.com/p/1')
    expect(screen.getByText(/TikTok: TikTok refused the photo\./)).toBeInTheDocument()
    expect(screen.getByText(/· Posted/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /Caption/ })).toHaveValue('Kept caption')
  })

  it('a picture not saved yet says so', () => {
    render(<ClientAds workspaceId={WS} ads={[ad()]} images={[{ ...picture, viewUrl: null, downloadUrl: null, postable: false }]} canPost={false} connectedPlatforms={[]} />)
    expect(screen.getByText(/This picture is still being saved/)).toBeInTheDocument()
  })
})
