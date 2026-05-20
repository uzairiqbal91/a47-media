import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

// Reduced motion so CountUp renders its final value synchronously (no IO needed).
vi.mock('@/hooks/useReducedMotion', () => ({ useReducedMotion: () => true }))

import { ThreeStatBlock } from '@/components/marketing/editorial/ThreeStatBlock'

describe('ThreeStatBlock (U11) countUp wiring', () => {
  beforeEach(() => cleanup())

  it('counts up integer stats (formatted) and renders non-integers as-is', () => {
    render(
      <ThreeStatBlock
        stats={[
          { value: '50,000+', label: 'Stories shipped' },
          { value: '7 days', label: 'Discovery to first story' },
          { value: '0.1%', label: 'Manual correction rate' },
        ]}
      />
    )
    // integer values count up and reformat with separators
    expect(screen.getByText('50,000+')).toBeInTheDocument()
    expect(screen.getByText('7 days')).toBeInTheDocument()
    // non-integer renders verbatim (no count-up)
    expect(screen.getByText('0.1%')).toBeInTheDocument()
  })
})
