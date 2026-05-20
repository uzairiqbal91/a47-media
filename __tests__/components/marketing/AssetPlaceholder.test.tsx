import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { AssetPlaceholder } from '@/components/marketing/AssetPlaceholder'

// AE3: a missing required asset renders a tasteful placeholder at the slot's
// dimensions, not a broken image.
describe('AssetPlaceholder', () => {
  beforeEach(() => cleanup())

  it('renders the label and an accessible role/name', () => {
    render(<AssetPlaceholder label="Timebeam logo" />)
    expect(screen.getByText('Timebeam logo')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Placeholder — Timebeam logo' })).toBeInTheDocument()
  })

  it('applies the slot aspect ratio and shows the hint', () => {
    render(<AssetPlaceholder label="Daman article screenshot" hint="browser chrome, 16:9" aspectClassName="aspect-square" />)
    const el = screen.getByRole('img', { name: /Daman article screenshot/ })
    expect(el.className).toContain('aspect-square')
    expect(screen.getByText('browser chrome, 16:9')).toBeInTheDocument()
  })
})
