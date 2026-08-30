import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AuthMosaic } from '../AuthMosaic'

describe('AuthMosaic', () => {
  it('keeps decorative inspiration in a desktop-only mosaic', () => {
    const { container } = render(<AuthMosaic />)

    const mosaic = container.querySelector('aside')
    expect(mosaic).toHaveClass('hidden', 'lg:flex')
    expect(mosaic).toHaveAttribute('aria-hidden', 'true')
    expect(mosaic!.querySelectorAll('[aria-label*="inspiration:"]')).not.toHaveLength(0)
    expect(container.querySelector('img, video')).toBeNull()
  })

  it('uses semantic foreground tokens for its dark decorative surface', () => {
    const { container } = render(<AuthMosaic />)

    expect(container.querySelector('h2')).toHaveClass('text-secondary-foreground')
    expect(container.querySelector('h2')).not.toHaveClass('text-white')
  })
})
