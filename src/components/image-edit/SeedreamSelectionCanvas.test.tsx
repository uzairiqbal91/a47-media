import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SeedreamSelectionCanvas } from './SeedreamSelectionCanvas'

describe('SeedreamSelectionCanvas', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('describes unchanged-area guidance without promising a hard mask', () => {
    render(
      <SeedreamSelectionCanvas
        imageUrl="https://example.com/source.png"
        imageAlt="Source"
        areas={[]}
        wholeImage={false}
        protectedAreas={[]}
        onAreaAdd={vi.fn()}
        onWholeImageChange={vi.fn()}
        onProtectedAreasChange={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: 'Keep unchanged' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Protect' })).not.toBeInTheDocument()
  })

  it('draws every marked area numbered, and the Whole tool targets the whole picture (ENG-2012)', () => {
    const onWholeImageChange = vi.fn()
    const { rerender } = render(
      <SeedreamSelectionCanvas
        imageUrl="https://example.com/source.png"
        imageAlt="Source"
        areas={[{ type: 'point', x: 100, y: 100 }, { type: 'bbox', x1: 200, y1: 200, x2: 400, y2: 400 }]}
        wholeImage={false}
        wholeLabel="Whole slide"
        protectedAreas={[]}
        onAreaAdd={vi.fn()}
        onWholeImageChange={onWholeImageChange}
        onProtectedAreasChange={vi.fn()}
      />,
    )
    const markers = screen.getAllByTestId('seedream-area-marker')
    expect(markers).toHaveLength(2)
    expect(markers[0]).toHaveTextContent('1')
    expect(markers[1]).toHaveTextContent('2')

    fireEvent.click(screen.getByRole('button', { name: 'Whole slide' }))
    expect(onWholeImageChange).toHaveBeenLastCalledWith(true)
    rerender(
      <SeedreamSelectionCanvas
        imageUrl="https://example.com/source.png"
        imageAlt="Source"
        areas={[{ type: 'point', x: 100, y: 100 }]}
        wholeImage
        wholeLabel="Whole slide"
        protectedAreas={[]}
        onAreaAdd={vi.fn()}
        onWholeImageChange={onWholeImageChange}
        onProtectedAreasChange={vi.fn()}
      />,
    )
    expect(screen.getByTestId('seedream-whole-image-target')).toBeInTheDocument()
    expect(screen.queryAllByTestId('seedream-area-marker')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Whole slide' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Box' }))
    expect(onWholeImageChange).toHaveBeenLastCalledWith(false)
  })
})
