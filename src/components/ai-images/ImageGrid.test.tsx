import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ImageGrid } from './ImageGrid'

describe('ImageGrid empty state', () => {
  it('uses the shared empty state with a creation action', () => {
    const onCreate = vi.fn()
    render(<ImageGrid images={[]} onImageClick={vi.fn()} onDelete={vi.fn()} onRetry={vi.fn()} onCreate={onCreate} />)
    screen.getByRole('button', { name: 'Create something' }).click()
    expect(onCreate).toHaveBeenCalledOnce()
  })
})
