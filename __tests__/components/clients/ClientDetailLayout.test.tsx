/**
 * Tests for `<ClientDetailLayout>` (U9).
 *
 * Thin layout — most assertions live on its two children
 * (`ClientMetadataHeader`, `PipelineStepper`). Here we only verify:
 *   1. Both children render (header + stepper)
 *   2. AM name and workspace name are passed through to the header
 *
 * The stepper is mocked to a sentinel so we don't pull in the full
 * WizardAccordion DOM here.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('@/components/clients/PipelineStepper', () => ({
  PipelineStepper: () => <div data-testid="pipeline-stepper-stub" />,
}))

// Avoid the network/router gymnastics — the layout is just plumbing.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))

import { ClientDetailLayout } from '@/components/clients/ClientDetailLayout'
import type { WorkspaceRow } from '@/lib/workspace/workspace-types'

function makeWorkspace(overrides: Partial<WorkspaceRow> = {}): WorkspaceRow {
  return {
    id: 'workspace-1',
    name: 'Acme Newsroom',
    slug: 'acme',
    lens_id: null,
    brand_kit_id: null,
    agent_config: {
      autoApproveEnabled: false,
      autoApproveThreshold: 90,
      reviewThreshold: 70,
      preferredFormats: [],
      maxDailyTokenBudget: 100000,
      enabledTools: [],
    },
    created_by: 'user-1',
    created_at: '2026-05-01T00:00:00Z',
    updated_at: '2026-05-09T12:00:00Z',
    archived_at: null,
    am_user_id: 'am-1',
    editorial_owner_name: 'Sam Park',
    interview_date: null,
    primary_beats: [],
    next_refresh_due: null,
    updated_by: 'edit-1',
    version: 3,
    sample_inputs: [],
    onboarding_status: 'onboarded',
    onboarded_at: null,
    onboarded_by: null,
    content_language: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('<ClientDetailLayout>', () => {
  it('renders both the metadata header and the pipeline stepper', () => {
    render(
      <ClientDetailLayout
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        sampleLens={null}
        qaLens={null}
        masterLens={null}
        interview={null}
        staffPublishers={[]}
        currentGuidelineVersion={null}
        guidelineVersions={[]}
        masterLensDefinitiveSet={false}
        masterLensDefinitiveAt={null}
        sampleInputsUpdatedAt={null}
        currentUserId="user-1"
        currentUserDisplayName="Andre"
      />
    )

    expect(screen.getByRole('heading', { name: /acme newsroom/i })).toBeInTheDocument()
    expect(screen.getByTestId('pipeline-stepper-stub')).toBeInTheDocument()
  })

  it('renders a back link to the clients index', () => {
    render(
      <ClientDetailLayout
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        sampleLens={null}
        qaLens={null}
        masterLens={null}
        interview={null}
        staffPublishers={[]}
        currentGuidelineVersion={null}
        guidelineVersions={[]}
        masterLensDefinitiveSet={false}
        masterLensDefinitiveAt={null}
        sampleInputsUpdatedAt={null}
        currentUserId="user-1"
        currentUserDisplayName="Andre"
      />
    )

    const backLink = screen.getByRole('link', { name: /all clients/i })
    expect(backLink).toBeInTheDocument()
    expect(backLink).toHaveAttribute('href', '/dashboard/clients')
  })

  it('passes the resolved AM display name through to the header', () => {
    render(
      <ClientDetailLayout
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName={null}
        sampleLens={null}
        qaLens={null}
        masterLens={null}
        interview={null}
        staffPublishers={[]}
        currentGuidelineVersion={null}
        guidelineVersions={[]}
        masterLensDefinitiveSet={false}
        masterLensDefinitiveAt={null}
        sampleInputsUpdatedAt={null}
        currentUserId="user-1"
        currentUserDisplayName="Andre"
      />
    )

    expect(screen.getByText('Jamie Lee')).toBeInTheDocument()
  })
})
