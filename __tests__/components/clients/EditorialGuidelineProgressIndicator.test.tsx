/**
 * Tests for `<EditorialGuidelineProgressIndicator>` (U7).
 *
 * Coverage:
 *   - isRunning=true → spinner + label visible.
 *   - isRunning=false → returns null (empty DOM output).
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { EditorialGuidelineProgressIndicator } from '@/components/clients/EditorialGuidelineProgressIndicator'

describe('<EditorialGuidelineProgressIndicator>', () => {
  it('renders spinner and label when isRunning=true', () => {
    const { container } = render(
      <EditorialGuidelineProgressIndicator
        isRunning
        label="Generating questions…"
      />
    )
    expect(screen.getByText('Generating questions…')).toBeInTheDocument()
    expect(screen.getByRole('status')).toBeInTheDocument()
    // The spinner is the inline Lucide svg.
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('returns null when isRunning=false', () => {
    const { container } = render(
      <EditorialGuidelineProgressIndicator isRunning={false} label="x" />
    )
    expect(container.firstChild).toBeNull()
  })
})
