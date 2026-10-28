/**
 * ENG-303 U11 — the media viewers at phone widths (R2, R11).
 *
 * `Test expectation`: stacking-versus-side-by-side and "fits the screen" are CSS-only
 * outcomes, unassertable under jsdom with `css: false` — the Verification Contract's
 * viewport sweep and device check cover them. What is assertable is that each viewer has
 * a named close control.
 */
import { afterEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { VideoPreviewDialog } from '@/components/shared/VideoPreviewDialog'
import { ImageLightbox } from '@/components/ai-images/ImageLightbox'
import type { VideoPreviewItem } from '@/components/shared/VideoPreviewDialog'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'

const video = {
  key: 'video:vid-1',
  id: 'vid-1',
  type: 'video',
  title: 'A newsroom at dawn',
  status: 'completed',
  prompt: 'A newsroom at dawn',
  model: 'seedance-2-0',
  mediaUrl: 'https://example.com/v.mp4',
  refunded: false,
  isFavorite: false,
  durationSeconds: 8,
  createdAt: new Date('2026-08-14T00:00:00Z').toISOString(),
  videoOptions: {},
} satisfies VideoPreviewItem

const image = {
  id: 'img-1',
  status: 'completed',
  prompt: 'A newsroom at dawn',
  size: '2K',
  image_url: 'https://example.com/i.png',
  created_at: new Date('2026-08-14T00:00:00Z').toISOString(),
} as unknown as AiImageGeneration

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('R11 — every remaining viewer closes through a control with an accessible name', () => {
  it('the video viewer', () => {
    render(
      <VideoPreviewDialog
        open
        item={video}
        onOpenChange={vi.fn()}
        onUpdate={vi.fn().mockResolvedValue(undefined)}
        onDelete={vi.fn().mockResolvedValue(undefined)}
        onCancel={vi.fn().mockResolvedValue(undefined)}
        onPrefill={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: 'Close video preview' })).toBeInTheDocument()
  })

  it('the image viewer', () => {
    render(
      <ImageLightbox
        images={[image]}
        currentIndex={0}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onCreateVariation={vi.fn()}
        onRegenerate={vi.fn()}
        onAnimate={vi.fn()}
        onUpdate={vi.fn().mockResolvedValue(undefined)}
        onEditReady={vi.fn().mockResolvedValue(undefined)}
      />
    )
    expect(screen.getByRole('button', { name: 'Close image preview' })).toBeInTheDocument()
  })

  it('hides split into layers on the image preview and keeps edit image', () => {
    const props = {
      images: [image],
      currentIndex: 0,
      onClose: vi.fn(),
      onDelete: vi.fn(),
      onCreateVariation: vi.fn(),
      onRegenerate: vi.fn(),
      onAnimate: vi.fn(),
      onUpdate: vi.fn().mockResolvedValue(undefined),
      onEditReady: vi.fn().mockResolvedValue(undefined),
    }
    const { unmount } = render(<ImageLightbox {...props} />)
    expect(screen.getByRole('button', { name: 'Edit image' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Split into layers' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hide layers' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('layer-decomposition-panel')).not.toBeInTheDocument()
    unmount()

    render(<ImageLightbox {...props} appearance="new-direction" />)
    expect(screen.getByRole('button', { name: 'Edit image' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Split into layers' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hide layers' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('layer-decomposition-panel')).not.toBeInTheDocument()
  })

  it('reopens a saved AI image edit with its original and result', async () => {
    const result = {
      ...image,
      id: 'img-result',
      image_url: 'https://example.com/result.png',
    } as unknown as AiImageGeneration
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      edit: {
        id: 'edit-1',
        status: 'ready',
        instruction: 'Replace the selected chart',
        selection: { type: 'point', x: 500, y: 250 },
        protected_areas: [],
        result_image_generation_id: result.id,
        result_image: result,
        error_message: null,
        created_at: '2026-09-09T00:00:00Z',
        completed_at: '2026-09-09T00:01:00Z',
      },
    }), { status: 200 })))

    render(
      <ImageLightbox
        images={[image, result]}
        currentIndex={0}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onCreateVariation={vi.fn()}
        onRegenerate={vi.fn()}
        onAnimate={vi.fn()}
        onUpdate={vi.fn().mockResolvedValue(undefined)}
        onEditReady={vi.fn().mockResolvedValue(undefined)}
      />
    )

    expect(await screen.findByText('Edited result ready')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'View edited result' })[0])

    expect(await screen.findByRole('dialog', { name: 'Edit image with Seedream 5.0 Pro' })).toBeInTheDocument()
    expect(screen.getByText('Original · unchanged')).toBeInTheDocument()
    expect(screen.getByAltText('Edited result for A newsroom at dawn')).toHaveAttribute(
      'src',
      'https://example.com/result.png',
    )
    expect(screen.getByRole('button', { name: 'Open edited image' })).toBeInTheDocument()
  })

  it('opens an edited result returned by the status API even when it is outside the gallery window', async () => {
    const result = {
      ...image,
      id: 'img-result-outside-window',
      image_url: 'https://example.com/result-outside-window.png',
    } as unknown as AiImageGeneration
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      edit: {
        id: 'edit-2',
        status: 'ready',
        instruction: 'Replace the selected chart',
        selection: { type: 'point', x: 500, y: 250 },
        protected_areas: [],
        result_image_generation_id: result.id,
        result_image: result,
        error_message: null,
        created_at: '2026-09-09T00:00:00Z',
        completed_at: '2026-09-09T00:01:00Z',
      },
    }), { status: 200 })))

    render(
      <ImageLightbox
        images={[image]}
        currentIndex={0}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onCreateVariation={vi.fn()}
        onRegenerate={vi.fn()}
        onAnimate={vi.fn()}
        onUpdate={vi.fn().mockResolvedValue(undefined)}
        onEditReady={vi.fn().mockResolvedValue(undefined)}
      />
    )

    fireEvent.click((await screen.findAllByRole('button', { name: 'View edited result' }))[0])

    expect(await screen.findByRole('dialog', { name: 'Edit image with Seedream 5.0 Pro' })).toBeInTheDocument()
    expect(screen.getByAltText('Edited result for A newsroom at dawn')).toHaveAttribute(
      'src',
      'https://example.com/result-outside-window.png',
    )
  })

  it('shows an unknown provider outcome as review-only instead of inviting another edit', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      edit: {
        id: 'edit-unknown',
        status: 'provider_unknown',
        instruction: 'Replace the selected chart',
        selection: { type: 'point', x: 500, y: 250 },
        protected_areas: [],
        result_image_generation_id: null,
        result_image: null,
        error_message: null,
        created_at: '2026-09-09T00:00:00Z',
        completed_at: null,
      },
    }), { status: 200 })))

    render(
      <ImageLightbox
        images={[image]}
        currentIndex={0}
        onClose={vi.fn()}
        onDelete={vi.fn()}
        onCreateVariation={vi.fn()}
        onRegenerate={vi.fn()}
        onAnimate={vi.fn()}
        onUpdate={vi.fn().mockResolvedValue(undefined)}
        onEditReady={vi.fn().mockResolvedValue(undefined)}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Edit needs review' }))

    expect((await screen.findAllByText('Provider outcome needs review')).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Create another edit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create edited result' })).not.toBeInTheDocument()
  })
})
