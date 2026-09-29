import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

import { PowerStudioLanding } from './PowerStudioLanding'

describe('PowerStudioLanding', () => {
  it('showcases UGC, Product, and Extend, and keeps canvas under My projects', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ projects: [] }),
    })))

    render(<PowerStudioLanding />)

    expect(screen.getByRole('heading', { name: 'Start from a product, or keep a clip going' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'UGC ad' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('button', { name: 'Product' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Extend' })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByRole('link', { name: 'Start a product shot' })).toHaveAttribute('href', '/dashboard/ai-videos#product-hero')
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Phone in hand' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Serum on stone' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'New canvas' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('tab', { name: 'UGC' }))
    expect(screen.queryByRole('button', { name: 'Serum on stone' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Phone in hand' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('tab', { name: 'All' }))
    expect(screen.queryByRole('button', { name: 'Canvas' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'UGC ad' }))
    expect(screen.getByRole('link', { name: 'Start a UGC ad' })).toHaveAttribute('href', '/dashboard/ai-videos#ugc-ad')

    await userEvent.click(screen.getByRole('button', { name: 'Extend' }))
    expect(screen.getByRole('link', { name: 'Extend a clip' })).toHaveAttribute('href', '/dashboard/power-studio/extend')
  })
})
