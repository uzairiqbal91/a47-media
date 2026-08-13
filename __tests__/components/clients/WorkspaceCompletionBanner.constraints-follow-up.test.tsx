/**
 * The go-live follow-up ask (U15 · R45): "Next: confirm the writer constraints…" renders in the
 * live completion banner ONLY when the workspace is live, the version the writer generates from
 * carries no confirmation, AND that promoted version is the one the card actually confirms (the
 * current draft).
 *
 * One negative fixture per conjunct, because the rule is a conjunction and a test that only
 * exercises the happy path cannot tell which half a regression broke:
 *   - not live (the amber states carry their own instructions)
 *   - already confirmed (nothing to ask for)
 *   - `applied === null` (the approved-version read failed — no claim on a failed read)
 *   - `applied.versionId === null` (nothing promoted — "runs on house limits" would be false)
 *   - `applied.versionId !== currentVersionId` (post-regenerate divergence, or the saver's
 *     stranding window where `currentVersionId` is null — the card confirms the CURRENT draft, so
 *     the CTA would promise something confirming does not deliver)
 *
 * Both levels are pinned: the pure predicate (`shouldOfferConstraintsFollowUp`) and the rendered
 * banner, so neither a predicate flip nor a render branch that stops consulting it survives.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import {
  CONSTRAINTS_FOLLOW_UP,
  LEGACY_CONSTRAINTS_FOLLOW_UP,
} from '@/lib/clients/onboarding-copy'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

import {
  WorkspaceCompletionBanner,
  shouldOfferConstraintsFollowUp,
} from '@/components/clients/WorkspaceCompletionBanner'

const CURRENT = 'version-1'
const UNCONFIRMED = { versionId: CURRENT, confirmationCoverage: null }
const COMPLETE = { versionId: CURRENT, confirmationCoverage: 'complete' as const }
const LEGACY = { versionId: CURRENT, confirmationCoverage: 'legacy' as const }

function renderBanner(
  overrides: Partial<React.ComponentProps<typeof WorkspaceCompletionBanner>> = {},
) {
  return render(
    <WorkspaceCompletionBanner
      state="live"
      workspaceId="workspace-1"
      lensId="lens-1"
      currentVersionId={CURRENT}
      liveSince="2026-08-01T00:00:00Z"
      liveBy="Andre"
      constraintsApplied={UNCONFIRMED}
      {...overrides}
    />,
  )
}

describe('shouldOfferConstraintsFollowUp — the conjunction, one fixture per conjunct', () => {
  it('offers the ask when live and the promoted version — which is the current one — is unconfirmed', () => {
    expect(shouldOfferConstraintsFollowUp('live', UNCONFIRMED, CURRENT)).toBe(true)
  })

  it('not when the workspace is not live', () => {
    for (const state of ['pending', 'promoted_not_live', 'check_failed'] as const) {
      expect(shouldOfferConstraintsFollowUp(state, UNCONFIRMED, CURRENT), state).toBe(false)
    }
  })

  it('not when the promoted version already carries a confirmation', () => {
    expect(
      shouldOfferConstraintsFollowUp(
        'live',
        { versionId: CURRENT, confirmationCoverage: 'complete' },
        CURRENT,
      ),
    ).toBe(false)
  })

  it('distinguishes a complete confirmation from a legacy one that still needs review', () => {
    expect(shouldOfferConstraintsFollowUp('live', COMPLETE, CURRENT)).toBe(false)
    expect(shouldOfferConstraintsFollowUp('live', LEGACY, CURRENT)).toBe(true)
  })

  it('not when the approved-version read failed — no claim on a failed read', () => {
    expect(shouldOfferConstraintsFollowUp('live', null, CURRENT)).toBe(false)
    expect(shouldOfferConstraintsFollowUp('live', undefined, CURRENT)).toBe(false)
  })

  it('not when nothing is promoted — "runs on house limits" would be false there', () => {
    expect(
      shouldOfferConstraintsFollowUp('live', { versionId: null, confirmationCoverage: null }, CURRENT),
    ).toBe(false)
  })

  it('not when the promoted version is NOT the current draft — confirming would not reach the writer', () => {
    // Post-regenerate: card pins the new draft, writer reads the older promoted row.
    expect(
      shouldOfferConstraintsFollowUp(
        'live',
        { versionId: 'version-old', confirmationCoverage: null },
        CURRENT,
      ),
    ).toBe(false)
    // The saver's stranding window: promoted version exists, no current row at all.
    expect(shouldOfferConstraintsFollowUp('live', UNCONFIRMED, null)).toBe(false)
  })
})

describe('the rendered banner', () => {
  it('live + unconfirmed on the current promoted version → the one-line CTA, linking to the card anchor', () => {
    renderBanner()
    const cta = screen.getByRole('link', { name: CONSTRAINTS_FOLLOW_UP })
    expect(cta).toHaveAttribute('href', '#writer-constraints')
  })

  it('not live → no CTA (even with the unconfirmed pair supplied)', () => {
    renderBanner({ state: 'promoted_not_live' })
    expect(screen.queryByText(CONSTRAINTS_FOLLOW_UP)).not.toBeInTheDocument()
  })

  it('live + confirmed → no CTA', () => {
    renderBanner({
      constraintsApplied: { versionId: CURRENT, confirmationCoverage: 'complete' },
    })
    expect(screen.queryByText(CONSTRAINTS_FOLLOW_UP)).not.toBeInTheDocument()
    // The live banner itself still renders — only the ask is absent.
    expect(screen.getByText(/this workspace is live/i)).toBeInTheDocument()
  })

  it('live + legacy confirmation → keeps the review CTA visible', () => {
    renderBanner({ constraintsApplied: LEGACY })
    const cta = screen.getByRole('link', { name: LEGACY_CONSTRAINTS_FOLLOW_UP })
    expect(cta).toHaveAttribute(
      'href',
      '#writer-constraints',
    )
    expect(cta).not.toHaveTextContent(/runs on house limits/i)
  })

  it('live + failed read (null) → no CTA', () => {
    renderBanner({ constraintsApplied: null })
    expect(screen.queryByText(CONSTRAINTS_FOLLOW_UP)).not.toBeInTheDocument()
  })

  it('live + nothing promoted → no CTA', () => {
    renderBanner({ constraintsApplied: { versionId: null, confirmationCoverage: null } })
    expect(screen.queryByText(CONSTRAINTS_FOLLOW_UP)).not.toBeInTheDocument()
  })

  it('live + promoted ≠ current (post-regenerate) → no CTA — the render consults the version conjunct', () => {
    renderBanner({
      constraintsApplied: { versionId: 'version-old', confirmationCoverage: null },
    })
    expect(screen.queryByText(CONSTRAINTS_FOLLOW_UP)).not.toBeInTheDocument()
  })
})
