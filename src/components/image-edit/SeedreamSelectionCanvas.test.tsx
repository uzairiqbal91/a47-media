import { render, screen } from '@testing-library/react'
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
        selection={null}
        protectedAreas={[]}
        onSelectionChange={vi.fn()}
        onProtectedAreasChange={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: 'Keep unchanged' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Protect' })).not.toBeInTheDocument()
  })
})
