/**
 * Tests for `<StatusMarkerPill>` (U6).
 *
 * Coverage:
 *   - All 7 marker states render the correct label text.
 *   - Each pill has an icon (Lucide icons render as SVGs).
 *   - aria-label format is `"<fieldLabel> status: <tooltip prose>"`.
 *   - The container classes (the design tokens and component contract surface tokens) match the spec.
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  StatusMarkerPill,
  STATUS_MARKER_SPEC,
} from '@/components/clients/StatusMarkerPill'
import type { StatusMarker } from '@/lib/clients/editorial-guideline-types'

const ALL_MARKERS: StatusMarker[] = [
  'INFERRED',
  'INFERRED_NEEDS_VALIDATION',
  'DEFAULT_APPLIED',
  'NEEDS_INTERVIEW',
  'NEEDS_TECH',
  'confirmed by interview',
  'confirmed by AM',
]

describe('<StatusMarkerPill>', () => {
  it.each(ALL_MARKERS)('renders the correct label for marker %s', marker => {
    render(<StatusMarkerPill marker={marker} fieldLabel="Field" />)
    const spec = STATUS_MARKER_SPEC[marker]
    expect(screen.getByText(spec.label)).toBeInTheDocument()
  })

  it.each(ALL_MARKERS)('renders an icon SVG for marker %s', marker => {
    const { container } = render(
      <StatusMarkerPill marker={marker} fieldLabel="Field" />
    )
    const svg = container.querySelector('svg')
    expect(svg).not.toBeNull()
    // The icon is sized h-3 w-3 per spec.
    expect(svg?.getAttribute('class')).toMatch(/h-3/)
    expect(svg?.getAttribute('class')).toMatch(/w-3/)
  })

  it('aria-label embeds field label + tooltip prose', () => {
    render(<StatusMarkerPill marker="INFERRED" fieldLabel="Primary beats" />)
    const pill = screen.getByRole('status')
    expect(pill).toHaveAttribute(
      'aria-label',
      'Primary beats status: AI inferred this from your inputs. Review and edit if needed.'
    )
  })

  it.each(ALL_MARKERS)(
    'applies the spec container classes for marker %s',
    marker => {
      render(<StatusMarkerPill marker={marker} fieldLabel="Field" />)
      const pill = screen.getByRole('status')
      const containerClasses = STATUS_MARKER_SPEC[marker].containerClasses
      for (const cls of containerClasses.split(/\s+/)) {
        if (cls) expect(pill).toHaveClass(cls)
      }
    }
  )

  it('every pill carries the shared base classes (rounded-full + border + text-xs)', () => {
    render(<StatusMarkerPill marker="NEEDS_INTERVIEW" fieldLabel="X" />)
    const pill = screen.getByRole('status')
    expect(pill).toHaveClass('inline-flex')
    expect(pill).toHaveClass('items-center')
    expect(pill).toHaveClass('rounded-full')
    expect(pill).toHaveClass('border')
    expect(pill).toHaveClass('text-xs')
  })

  it('tooltip prose for `confirmed by interview` mentions interview confirmation', () => {
    // Indirect check — the tooltip itself is portal'd by Radix and isn't
    // mounted until hover. We assert via STATUS_MARKER_SPEC, the single
    // source of truth that's also rendered into aria-label.
    expect(STATUS_MARKER_SPEC['confirmed by interview'].tooltip).toMatch(
      /interview/i
    )
    expect(STATUS_MARKER_SPEC['confirmed by AM'].tooltip).toMatch(/AM/)
  })
})
