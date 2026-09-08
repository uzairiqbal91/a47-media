import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AuthMosaic } from '../AuthMosaic'

describe('AuthMosaic', () => {
  it('keeps a real-image inspiration collage in a desktop-only brand panel', () => {
    const { container } = render(<AuthMosaic />)

    const mosaic = container.querySelector('aside')
    expect(mosaic).toHaveClass('hidden', 'lg:flex')
    expect(mosaic).toHaveAttribute('aria-hidden', 'true')
    expect(mosaic).toHaveClass('bg-background')
    expect(mosaic!.querySelectorAll('img')).toHaveLength(8)
    expect(screen.getByText('Make what you imagine.')).toBeInTheDocument()
  })

  it('uses the light creator palette instead of the retired dark editorial panel', () => {
    const { container } = render(<AuthMosaic />)

    expect(container.querySelector('h2')).toHaveClass('text-foreground')
    expect(container.querySelector('aside')).not.toHaveClass('bg-secondary')
  })
})
