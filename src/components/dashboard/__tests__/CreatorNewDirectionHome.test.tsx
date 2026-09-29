import { render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CreatorNewDirectionHome } from '../CreatorNewDirectionHome'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))

describe('CreatorNewDirectionHome UGC rail', () => {
  it('shows the four real UGC clips instead of the image starters', () => {
    render(<CreatorNewDirectionHome />)
    const ugc = screen.getByRole('region', { name: 'UGC' })

    expect(within(ugc).getByText('Plated dish')).toBeInTheDocument()
    expect(within(ugc).getByText('Terrace door')).toBeInTheDocument()
    expect(within(ugc).getByText('Gallery walk')).toBeInTheDocument()
    expect(within(ugc).getByText('Café rush')).toBeInTheDocument()
    expect(within(ugc).queryByText('Soft horizon')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('Kickflip')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('Poolside modern')).not.toBeInTheDocument()
    expect(within(ugc).queryByText('Three olives')).not.toBeInTheDocument()
  })
})
