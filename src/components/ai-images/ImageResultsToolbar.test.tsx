import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ImageResultsToolbar } from './ImageResultsToolbar'
import { ImageGrid } from './ImageGrid'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'

const image = (id: string): AiImageGeneration => ({
  id,
  publisher_id: 'publisher-1',
  prompt: `Image ${id}`,
  size: '2K',
  status: 'completed',
  image_url: `https://example.test/${id}.png`,
  created_at: '2026-08-30T10:00:00.000Z',
  updated_at: '2026-08-30T10:00:00.000Z',
})

describe('Image results workspace', () => {
  it('keeps newest grid results visible by default', () => {
    render(
      <>
        <ImageResultsToolbar resultCount={4} />
        <ImageGrid
          images={['one', 'two', 'three', 'four'].map(image)}
          onImageClick={() => undefined}
          onDelete={() => undefined}
          onRetry={() => undefined}
          onCreate={() => undefined}
        />
      </>,
    )

    const sort = screen.getByRole('combobox', { name: 'Sort images' })
    const gridView = screen.getByRole('button', { name: 'Grid view' })
    expect(sort.tagName).toBe('BUTTON')
    expect(sort).toHaveTextContent('Newest')
    expect(gridView).toHaveAttribute('aria-pressed', 'true')
    expect(gridView.parentElement).toHaveClass('rounded-lg', 'overflow-hidden')
    expect(screen.getAllByTestId('image-result')).toHaveLength(4)
  })
})
