import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ImageGrid } from './ImageGrid'
import type { AiImageGeneration } from '@/lib/ai/ai-image-models'

const image: AiImageGeneration = {
  id: 'image-1',
  publisher_id: 'publisher-1',
  prompt: 'A newspaper illustration at sunrise',
  size: '2K',
  model: 'seedream',
  status: 'completed',
  image_url: 'https://media.example/image.png',
  created_at: '2026-08-30T10:00:00.000Z',
  updated_at: '2026-08-30T10:00:00.000Z',
}

describe('ImageGrid empty state', () => {
  it('uses the shared empty state with a creation action', () => {
    const onCreate = vi.fn()
    render(<ImageGrid images={[]} onImageClick={vi.fn()} onDelete={vi.fn()} onRetry={vi.fn()} onCreate={onCreate} />)
    screen.getByRole('button', { name: 'Create something' }).click()
    expect(onCreate).toHaveBeenCalledOnce()
  })

  it('renders image details beside the thumbnail in list view', () => {
    const onImageClick = vi.fn()
    render(
      <ImageGrid
        images={[image]}
        onImageClick={onImageClick}
        onDelete={vi.fn()}
        onRetry={vi.fn()}
        onCreate={vi.fn()}
        view="list"
      />,
    )

    expect(screen.getByText(image.prompt)).toBeVisible()
    expect(screen.getByText('Seedream 5.0')).toBeVisible()
    expect(screen.getByText(/2K/)).toBeVisible()
    expect(screen.getByText('Aug 30, 2026')).toBeVisible()

    screen.getByText(image.prompt).click()
    expect(onImageClick).toHaveBeenCalledWith(0)
  })
})
