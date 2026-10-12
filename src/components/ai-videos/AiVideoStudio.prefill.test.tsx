vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CREATOR_ONBOARDING_PREFILL_STORAGE_KEY } from '@/lib/onboarding/creator-onboarding'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'

vi.mock('@/components/credits/CreditBalanceProvider', () => ({ useCreditBalance: () => ({ balance: 10 }) }))
vi.mock('@/hooks/useIsPhoneViewport', () => ({ useIsPhoneViewport: () => false }))
vi.mock('./VideoHistoryList', () => ({
  VideoHistoryList: ({ videos, onPrefill, onUpdateMetadata }: {
    videos: AiVideoGeneration[]
    onPrefill: (video: AiVideoGeneration) => void
    onUpdateMetadata: (video: AiVideoGeneration, update: { title?: string; isFavorite?: boolean }) => void
  }) => videos[0] ? (
    <div>
      <button onClick={() => onPrefill(videos[0])}>Prefill selected video</button>
      <button onClick={() => onUpdateMetadata(videos[0], { title: 'Renamed cut', isFavorite: true })}>Update selected video</button>
      <output data-testid="video-metadata">{JSON.stringify({ title: videos[0].display_name, favorite: videos[0].is_favorite })}</output>
    </div>
  ) : null,
}))
vi.mock('@/components/shared/FloatingProcessingIndicator', () => ({ FloatingProcessingIndicator: () => null }))
vi.mock('./VideoGeneratorForm', () => ({ VideoGeneratorForm: ({ prefillData, onAutoSelect }: { prefillData: unknown; onAutoSelect?: () => void }) => (
  <>
    <button onClick={onAutoSelect}>Select Auto from model picker</button>
    <output data-testid="video-prefill">{JSON.stringify(prefillData)}</output>
  </>
) }))
vi.mock('./VideoReferenceUploader', () => ({
  VideoReferenceUploader: ({ onChange }: { onChange: (refs: unknown[]) => void }) => (
    <button onClick={() => onChange([{ id: '00000000-0000-4000-8000-000000000001', type: 'image', url: 'https://storage.test/image.webp' }])}>Attach Auto reference</button>
  ),
}))

import { AiVideoStudio } from './AiVideoStudio'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'

describe('AiVideoStudio creation prefill', () => {
  beforeEach(() => sessionStorage.clear())
  afterEach(() => vi.unstubAllGlobals())

  it('keeps the default flag-off flow Manual with no selector', () => {
    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)
    expect(screen.getByTestId('video-prefill')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Automatic video generator' })).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Video creation mode' })).not.toBeInTheDocument()
  })

  it('moves between Auto configuration and the manual model picker without mode pills', async () => {
    const user = userEvent.setup()
    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} autoRouterEnabled />)
    expect(screen.getByRole('region', { name: 'Automatic video generator' })).toBeInTheDocument()
    expect(screen.queryByTestId('video-prefill')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Video creation mode' })).not.toBeInTheDocument()

    fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), { target: { value: 'A quiet forest' } })
    await user.click(screen.getByRole('button', { name: 'Attach Auto reference' }))
    await user.click(screen.getByRole('button', { name: 'Choose video model' }))
    await user.click(screen.getByRole('option', { name: /Seedance 2\.5/i }))
    expect(screen.queryByRole('region', { name: 'Automatic video generator' })).not.toBeInTheDocument()
    expect(JSON.parse(screen.getByTestId('video-prefill').textContent ?? '{}')).toEqual({ prompt: 'A quiet forest', model: 'seedance-2-5' })

    await user.click(screen.getByRole('button', { name: 'Select Auto from model picker' }))
    expect(screen.getByRole('region', { name: 'Automatic video generator' })).toBeInTheDocument()
  })

  it('starts initial drafts in Manual even when Auto is enabled', () => {
    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} autoRouterEnabled initialDraft={{ mode: 'video', prompt: 'My initial draft' }} />)
    expect(screen.queryByRole('region', { name: 'Automatic video generator' })).not.toBeInTheDocument()
    expect(screen.getByTestId('video-prefill')).toHaveTextContent('My initial draft')
    expect(screen.queryByRole('group', { name: 'Video creation mode' })).not.toBeInTheDocument()
  })

  it.each(['source', 'inspiration'] as const)('mounts Manual before a session %s import and cannot overwrite Auto', async source => {
    saveCreationPrefill({ mode: 'video', prompt: 'Imported scene', ...(source === 'source'
      ? { sourceImageId: '44444444-4444-4444-8444-444444444444' }
      : { referenceUrl: '/inspiration/images/monumental-gateway.webp' }) })
    let finishImport!: (response: Response) => void
    const fetch = vi.fn((url: string) => {
      expect(screen.getByTestId('video-prefill')).toBeInTheDocument()
      expect(screen.queryByRole('region', { name: 'Automatic video generator' })).not.toBeInTheDocument()
      if (url.startsWith('/inspiration/')) return Promise.resolve(new Response(new Blob(['image']), { headers: { 'content-type': 'image/webp' } }))
      return new Promise<Response>(resolve => { finishImport = resolve })
    })
    vi.stubGlobal('fetch', fetch)
    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} autoRouterEnabled />)
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(source === 'source' ? 1 : 2))
    expect(screen.queryByRole('button', { name: 'Choose a model' })).not.toBeInTheDocument()
    await act(async () => {
      finishImport(new Response(JSON.stringify({ url: 'https://storage.test/import.webp' })))
    })
    await waitFor(() => expect(screen.getByTestId('video-prefill')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Select Auto from model picker' }))
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue('')
    expect(screen.queryByTestId('video-prefill')).not.toBeInTheDocument()
  })

  it('consumes a safe refined-video prefill with original model, settings, and negative prompt', async () => {
    saveCreationPrefill({ mode: 'video', prompt: 'A slow orbit around Earth', model: 'seedance-2-0', negativePrompt: 'text overlays', options: { ratio: '9:16', duration: 8, resolution: '1080p', firstFrameUrl: 'https://unsafe.example/frame.png' } })
    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)
    expect(JSON.parse(await screen.findByTestId('video-prefill').then(node => node.textContent ?? '{}'))).toEqual({ prompt: 'A slow orbit around Earth', model: 'seedance-2-0', negativePrompt: 'text overlays', options: { ratio: '9:16', duration: 8, resolution: '1080p' } })
  })

  it('imports an inspiration reference and restores it as a visible Seedance reference image', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(new Blob(['image']), { status: 200, headers: { 'content-type': 'image/webp' } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/inspiration.webp' }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)

    render(<AiVideoStudio
      initialVideos={[]}
      maxConcurrent={2}
      initialDraft={{ mode: 'video', prompt: 'A moving variation', referenceUrl: '/inspiration/images/monumental-gateway.webp' }}
    />)

    await waitFor(() => expect(JSON.parse(screen.getByTestId('video-prefill').textContent ?? '{}')).toEqual({
      prompt: 'A moving variation',
      options: {
        references: [{
          type: 'image',
          role: 'reference_image',
          url: 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/inspiration.webp',
          fileName: 'inspiration-reference.webp',
        }],
      },
    }))
  })

  it('imports a selected creation and restores it as the visible first frame', async () => {
    const sourceImageId = '44444444-4444-4444-8444-444444444444'
    sessionStorage.setItem(CREATOR_ONBOARDING_PREFILL_STORAGE_KEY, JSON.stringify({
      draft: { mode: 'video', prompt: 'Animate this scene', sourceImageId },
      expiresAt: Date.now() + 60_000,
    }))
    const uploadedUrl = 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/source.webp'
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ url: uploadedUrl }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)

    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)

    await waitFor(() => expect(JSON.parse(screen.getByTestId('video-prefill').textContent ?? '{}')).toEqual({
      prompt: 'Animate this scene',
      options: {
        references: [{
          type: 'image',
          role: 'first_frame',
          url: uploadedUrl,
          fileName: 'source-image.webp',
        }],
      },
    }))
    expect(fetch).toHaveBeenCalledWith('/api/v1/ai-videos/upload-frame', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ sourceImageId }),
    }))
    expect(fetch).not.toHaveBeenCalledWith('/api/v1/ai-videos/enhance-prompt', expect.anything())
  })

  it('fills a motion starter after Animate in Video, not the still image prompt', async () => {
    const sourceImageId = '44444444-4444-4444-8444-444444444444'
    saveCreationPrefill({ mode: 'video', prompt: '', sourceImageId })
    const uploadedUrl = 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/source.webp'
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: uploadedUrl }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ enhancedPrompt: 'Slow push in. Fabric lifts in the wind.' }), { status: 200 }))
    vi.stubGlobal('fetch', fetch)

    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)

    await waitFor(() => expect(JSON.parse(screen.getByTestId('video-prefill').textContent ?? '{}')).toEqual({
      prompt: 'Slow push in. Fabric lifts in the wind.',
      options: {
        references: [{
          type: 'image',
          role: 'first_frame',
          url: uploadedUrl,
          fileName: 'source-image.webp',
        }],
      },
    }))
    expect(fetch).toHaveBeenCalledWith('/api/v1/ai-videos/enhance-prompt', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        prompt: '',
        model: 'seedance-2-5',
        animateFromImage: true,
        firstFrameUrl: uploadedUrl,
        references: [{ type: 'image', role: 'first_frame', url: uploadedUrl }],
      }),
    }))
  })

  it('keeps the first frame and an empty prompt when the motion starter fails', async () => {
    const sourceImageId = '44444444-4444-4444-8444-444444444444'
    saveCreationPrefill({ mode: 'video', prompt: '', sourceImageId })
    const uploadedUrl = 'https://project.supabase.co/storage/v1/object/public/ai_videos/publisher-1/uploads/source.webp'
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ url: uploadedUrl }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Failed to enhance prompt. Please try again.' }), { status: 500 }))
    vi.stubGlobal('fetch', fetch)

    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('video-prefill').textContent ?? '{}')).toEqual({
      prompt: '',
      options: {
        references: [{
          type: 'image',
          role: 'first_frame',
          url: uploadedUrl,
          fileName: 'source-image.webp',
        }],
      },
    }))
  })

  it('uses the same two-container desktop hierarchy as AI Images', () => {
    render(<AiVideoStudio initialVideos={[]} maxConcurrent={2} />)

    const creationControls = screen.getByRole('region', { name: 'Video creation controls' })
    expect(creationControls).toBeInTheDocument()
    expect(within(creationControls).queryByText('Create', { exact: true })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Create video' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Video creations library' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Creations' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Sort videos' })).toHaveTextContent('Newest')
    expect(screen.getByRole('button', { name: 'Grid view' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText(/credits$/i)).not.toBeInTheDocument()
  })

  it('prefills the ordinary form with sanitized original settings', async () => {
    const user = userEvent.setup()
    const video = {
      id: 'video-1', publisher_id: 'publisher-1', prompt: 'Original prompt', model: 'seedance-2-0',
      negative_prompt: 'No text', options: { ratio: '9:16', duration: 8, firstFrameUrl: 'https://unsafe.example/frame.png' },
      status: 'completed', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
      credit_cost: 10, credits_refunded: false, storage_provider: 'supabase',
    } as AiVideoGeneration
    render(<AiVideoStudio initialVideos={[video]} maxConcurrent={2} autoRouterEnabled />)

    await user.click(screen.getByRole('button', { name: 'Prefill selected video' }))

    expect(JSON.parse(screen.getByTestId('video-prefill').textContent ?? '{}')).toEqual({
      prompt: 'Original prompt', model: 'seedance-2-0', negativePrompt: 'No text', options: { ratio: '9:16', duration: 8 },
    })
  })

  it('brings the original run’s own photos and videos back into the form', async () => {
    const previous = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'
    const user = userEvent.setup()
    const ownerId = 'publisher-1'
    const photo = `https://project.supabase.co/storage/v1/object/public/ai_videos/${ownerId}/uploads/car.jpg`
    const clip = `https://project.supabase.co/storage/v1/object/public/ai_videos/${ownerId}/uploads/clip.mp4`
    const video = {
      id: 'video-1', publisher_id: ownerId, prompt: 'Original prompt', model: 'seedance-2-0',
      negative_prompt: 'No text',
      options: {
        ratio: '9:16',
        duration: 8,
        firstFrameUrl: 'https://unsafe.example/frame.png',
        references: [
          { type: 'image', role: 'reference_image', url: photo, fileName: 'car.jpg' },
          { type: 'video', role: 'reference_video', url: clip, fileName: 'clip.mp4', durationSec: 6 },
          { type: 'image', role: 'reference_image', url: 'https://tos.example/provider.jpg' },
        ],
      },
      status: 'completed', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
      credit_cost: 10, credits_refunded: false, storage_provider: 'supabase',
    } as AiVideoGeneration
    try {
      render(<AiVideoStudio initialVideos={[video]} maxConcurrent={2} autoRouterEnabled />)
      await user.click(screen.getByRole('button', { name: 'Prefill selected video' }))
      expect(JSON.parse(screen.getByTestId('video-prefill').textContent ?? '{}')).toEqual({
        prompt: 'Original prompt',
        model: 'seedance-2-0',
        negativePrompt: 'No text',
        options: {
          ratio: '9:16',
          duration: 8,
          references: [
            { type: 'image', role: 'reference_image', url: photo, fileName: 'car.jpg' },
            { type: 'video', role: 'reference_video', url: clip, fileName: 'clip.mp4', durationSec: 6 },
          ],
        },
      })
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = previous
    }
  })

  it('persists rename and favourite metadata and updates the source collection', async () => {
    const user = userEvent.setup()
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ metadata: { displayName: 'Renamed cut', isFavorite: true } }),
    })
    vi.stubGlobal('fetch', fetch)
    const video = {
      id: 'video-1', publisher_id: 'publisher-1', prompt: 'Original prompt', model: 'seedance-2-0',
      options: {}, status: 'completed', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z',
      credit_cost: 10, credits_refunded: false, storage_provider: 'supabase',
    } as AiVideoGeneration
    render(<AiVideoStudio initialVideos={[video]} maxConcurrent={2} />)

    await user.click(screen.getByRole('button', { name: 'Update selected video' }))

    await waitFor(() => expect(screen.getByTestId('video-metadata')).toHaveTextContent('Renamed cut'))
    expect(fetch).toHaveBeenCalledWith('/api/media-library/video/video-1/metadata', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ displayName: 'Renamed cut', isFavorite: true }),
    }))
    expect(screen.getByTestId('video-metadata')).toHaveTextContent('"favorite":true')
  })

  it('preserves rename and favourite metadata when polling replaces a generation row', async () => {
    const polledVideo = {
      id: 'video-1', publisher_id: 'publisher-1', prompt: 'Original prompt', model: 'seedance-2-0',
      options: {}, status: 'completed', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:01:00Z',
      credit_cost: 10, credits_refunded: false, storage_provider: 'supabase', video_url: 'https://media.example/final.mp4',
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => polledVideo }))
    const processingVideo = {
      ...polledVideo,
      status: 'processing',
      video_url: null,
      display_name: 'Renamed cut',
      is_favorite: true,
    } as AiVideoGeneration

    render(<AiVideoStudio initialVideos={[processingVideo]} maxConcurrent={2} />)

    await waitFor(() => expect(screen.getByTestId('video-metadata')).toHaveTextContent('Renamed cut'))
    expect(screen.getByTestId('video-metadata')).toHaveTextContent('"favorite":true')
  })
})


it('replaces an earlier retry when a mounted studio receives another saved Recreate', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  const video = { id: 'old-video', publisher_id: 'owner', prompt: 'Earlier retry', model: 'seedance-2-0', options: { ratio: '9:16', duration: 8 }, status: 'completed', created_at: '2026-09-01T00:00:00Z', updated_at: '2026-09-01T00:00:00Z', credit_cost: 10, credits_refunded: false, storage_provider: 'supabase' } as AiVideoGeneration
  const { rerender } = render(<AiVideoStudio initialVideos={[video]} maxConcurrent={2} />)
  await userEvent.click(screen.getByRole('button', { name: 'Prefill selected video' }))
  expect(screen.getByTestId('video-prefill')).toHaveTextContent('Earlier retry')
  rerender(<AiVideoStudio initialVideos={[video]} maxConcurrent={2} initialRecreation={{ kind: 'video', id: 'new-video', ownerId: 'owner', draft: { mode: 'video', prompt: 'New saved choice', model: 'seedance-2-0', negativePrompt: 'No logos', options: { ratio: '16:9', duration: 10 } } }} />)
  expect(JSON.parse(screen.getByTestId('video-prefill').textContent ?? '{}')).toMatchObject({ prompt: 'New saved choice', negativePrompt: 'No logos', options: { ratio: '16:9', duration: 10 } })
  expect(fetcher).not.toHaveBeenCalled()
})
