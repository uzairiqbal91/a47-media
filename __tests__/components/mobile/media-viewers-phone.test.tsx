/**
 * ENG-303 U11 — the media viewers at phone widths (R2, R11).
 *
 * `Test expectation`: stacking-versus-side-by-side and "fits the screen" are CSS-only
 * outcomes, unassertable under jsdom with `css: false` — the Verification Contract's
 * viewport sweep and device check cover them. What is assertable is that each viewer has
 * a named close control.
 */
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { VideoPreviewDialog } from '@/components/shared/VideoPreviewDialog'
import { ImageLightbox } from '@/components/ai-images/ImageLightbox'
import type { VideoPreviewItem } from '@/components/shared/VideoPreviewDialog'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'

vi.mock('@/components/ai-images/LayerDecompositionPanel', () => ({
  LayerDecompositionPanel: ({ startEndpoint }: { startEndpoint: string }) => (
    <div data-testid="layer-decomposition-panel">{startEndpoint}</div>
  ),
}))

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
    expect(screen.getByRole('button', { name: 'Close video viewer' })).toBeInTheDocument()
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
      />
    )
    expect(screen.getByRole('button', { name: 'Close image viewer' })).toBeInTheDocument()
  })

  it('keeps layer decomposition available in the shared image preview', () => {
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
      />
    )

    fireEvent.click(screen.getByRole('button', { name: 'Split into layers' }))
    expect(screen.getByTestId('layer-decomposition-panel')).toHaveTextContent('/api/ai-images/img-1/decompositions')
    expect(screen.getByRole('button', { name: 'Hide layers' })).toBeInTheDocument()
  })
})
