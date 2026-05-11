/**
 * Tests for `<EditorialGuidelineStaleInputBadge>` (U7, R19 + R20).
 *
 * Coverage:
 *   - Master Lens only stale → renders the Master Lens copy variant.
 *   - Both stale → renders the both-changed copy.
 *   - Neither stale → returns null.
 *   - Dismiss via X → component returns null.
 *   - Dismiss survives parent re-render (useRef pattern, mirrors IntakeBanner).
 *   - isRegenerating=true → regenerate button disabled + spinner visible.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { EditorialGuidelineStaleInputBadge } from '@/components/clients/EditorialGuidelineStaleInputBadge'

describe('<EditorialGuidelineStaleInputBadge>', () => {
  it('renders the Master Lens copy variant when only the lens is stale', () => {
    render(
      <EditorialGuidelineStaleInputBadge
        workspaceLensDefinitiveAt="2026-05-10T00:00:00Z"
        workspaceSampleInputsUpdatedAt={null}
        guidelineCreatedAt="2026-05-01T00:00:00Z"
        isRegenerating={false}
        onRegenerate={vi.fn().mockResolvedValue(undefined)}
      />
    )
    expect(
      screen.getByText(/Master Lens updated/i)
    ).toBeInTheDocument()
    expect(
      screen.queryByText(
        /Master Lens and writing samples updated since this guideline/i
      )
    ).toBeNull()
  })

  it('renders the both-changed copy when both lens and samples are stale', () => {
    render(
      <EditorialGuidelineStaleInputBadge
        workspaceLensDefinitiveAt="2026-05-10T00:00:00Z"
        workspaceSampleInputsUpdatedAt="2026-05-09T00:00:00Z"
        guidelineCreatedAt="2026-05-01T00:00:00Z"
        isRegenerating={false}
        onRegenerate={vi.fn().mockResolvedValue(undefined)}
      />
    )
    expect(
      screen.getByText(
        /Master Lens and writing samples updated since this guideline was generated/i
      )
    ).toBeInTheDocument()
  })

  it('returns null when neither lens nor samples are stale', () => {
    const { container } = render(
      <EditorialGuidelineStaleInputBadge
        workspaceLensDefinitiveAt="2026-04-01T00:00:00Z"
        workspaceSampleInputsUpdatedAt="2026-04-15T00:00:00Z"
        guidelineCreatedAt="2026-05-01T00:00:00Z"
        isRegenerating={false}
        onRegenerate={vi.fn().mockResolvedValue(undefined)}
      />
    )
    expect(container.firstChild).toBeNull()
  })

  it('returns null after dismiss is clicked', () => {
    render(
      <EditorialGuidelineStaleInputBadge
        workspaceLensDefinitiveAt="2026-05-10T00:00:00Z"
        workspaceSampleInputsUpdatedAt={null}
        guidelineCreatedAt="2026-05-01T00:00:00Z"
        isRegenerating={false}
        onRegenerate={vi.fn().mockResolvedValue(undefined)}
      />
    )
    expect(screen.getByRole('status')).toBeInTheDocument()
    fireEvent.click(
      screen.getByRole('button', { name: /dismiss for this session/i })
    )
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('keeps the badge dismissed across parent re-renders (useRef pattern)', () => {
    const { rerender } = render(
      <EditorialGuidelineStaleInputBadge
        workspaceLensDefinitiveAt="2026-05-10T00:00:00Z"
        workspaceSampleInputsUpdatedAt={null}
        guidelineCreatedAt="2026-05-01T00:00:00Z"
        isRegenerating={false}
        onRegenerate={vi.fn().mockResolvedValue(undefined)}
      />
    )
    fireEvent.click(
      screen.getByRole('button', { name: /dismiss for this session/i })
    )
    expect(screen.queryByRole('status')).toBeNull()

    // Simulate router.refresh(): same component instance, fresh props.
    rerender(
      <EditorialGuidelineStaleInputBadge
        workspaceLensDefinitiveAt="2026-05-11T00:00:00Z"
        workspaceSampleInputsUpdatedAt={null}
        guidelineCreatedAt="2026-05-01T00:00:00Z"
        isRegenerating={false}
        onRegenerate={vi.fn().mockResolvedValue(undefined)}
      />
    )
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('disables the regenerate button and shows a spinner when isRegenerating=true', () => {
    render(
      <EditorialGuidelineStaleInputBadge
        workspaceLensDefinitiveAt="2026-05-10T00:00:00Z"
        workspaceSampleInputsUpdatedAt={null}
        guidelineCreatedAt="2026-05-01T00:00:00Z"
        isRegenerating
        onRegenerate={vi.fn().mockResolvedValue(undefined)}
      />
    )
    const button = screen.getByRole('button', {
      name: /regenerate editorial guideline from current inputs/i,
    })
    expect(button).toBeDisabled()
    expect(screen.getByText(/Regenerating…/i)).toBeInTheDocument()
  })
})
