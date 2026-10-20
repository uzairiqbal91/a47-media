import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { InstagramPreview, initialsOf } from './InstagramPreview'

const base = {
  username: 'pandanlane',
  displayName: 'Pandan Lane',
  aspectRatio: '1080 / 1350',
  caption: 'Cold brew, now in cans.',
  title: 'Cans are here',
}

describe('InstagramPreview', () => {
  it('moves through a carousel with arrows that hide at the ends, dots and an i/n counter', () => {
    render(<InstagramPreview {...base} images={['a.png', 'b.png', 'c.png']} />)

    expect(screen.getByText('1/3')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Previous slide' })).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Slide 1 of 3: Cans are here' })).toHaveAttribute('src', 'a.png')
    const dots = screen.getByTestId('carousel-dots').querySelectorAll('i')
    expect(dots).toHaveLength(3)
    expect(dots[0]).toHaveAttribute('data-active', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    expect(screen.getByText('2/3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous slide' })).toBeInTheDocument()
    expect(screen.getByTestId('carousel-dots').querySelectorAll('i')[1]).toHaveAttribute('data-active', 'true')

    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    expect(screen.getByText('3/3')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next slide' })).not.toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Slide 3 of 3: Cans are here' })).toHaveAttribute('src', 'c.png')
  })

  it('moves with the Left and Right keys while the media has focus', () => {
    render(<InstagramPreview {...base} images={['a.png', 'b.png']} />)
    const region = screen.getByRole('region', { name: /Carousel, 2 slides/ })
    fireEvent.keyDown(region, { key: 'ArrowRight' })
    expect(screen.getByText('2/2')).toBeInTheDocument()
    fireEvent.keyDown(region, { key: 'ArrowRight' })
    expect(screen.getByText('2/2')).toBeInTheDocument()
    fireEvent.keyDown(region, { key: 'ArrowLeft' })
    expect(screen.getByText('1/2')).toBeInTheDocument()
  })

  it('starts at the first slide when the pictures change', () => {
    const { rerender } = render(<InstagramPreview {...base} images={['a.png', 'b.png', 'c.png']} />)
    fireEvent.click(screen.getByRole('button', { name: 'Next slide' }))
    expect(screen.getByText('2/3')).toBeInTheDocument()

    rerender(<InstagramPreview {...base} images={['d.png', 'e.png', 'f.png']} />)
    expect(screen.getByText('1/3')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Slide 1 of 3: Cans are here' })).toHaveAttribute('src', 'd.png')
    expect(screen.queryByRole('button', { name: 'Previous slide' })).not.toBeInTheDocument()
  })

  it('shows a single image with no carousel controls, at the real aspect ratio', () => {
    const { container } = render(<InstagramPreview {...base} aspectRatio="1 / 1" images={['a.png']} />)
    expect(screen.getByRole('img', { name: 'Cans are here' })).toBeInTheDocument()
    expect(screen.queryByText('1/1')).not.toBeInTheDocument()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
    expect(container.querySelector('[style*="aspect-ratio"]')).toHaveStyle({ aspectRatio: '1 / 1' })
  })

  it('shows the handle and caption, falling back to the workspace name', () => {
    render(<InstagramPreview {...base} username={null} images={['a.png']} />)
    expect(screen.getAllByText('Pandan Lane')).toHaveLength(2)
    expect(screen.getByText(/Cold brew, now in cans\./)).toBeInTheDocument()
    expect(initialsOf('Pandan Lane')).toBe('PL')
    expect(initialsOf('Brew')).toBe('BR')
  })

  it('says the picture is still being made when there is none', () => {
    render(<InstagramPreview {...base} images={[]} />)
    expect(screen.getByText('The picture for this post is still being made.')).toBeInTheDocument()
  })
})
