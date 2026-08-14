import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ModelTabSelector } from './ModelTabSelector'

describe('ModelTabSelector', () => {
  it('marks the Seedance 2.5 version as hot', () => {
    render(<ModelTabSelector selectedModel="seedance-2-5" onSelect={vi.fn()} />)

    expect(screen.getByText('HOT')).toBeInTheDocument()
  })
})
