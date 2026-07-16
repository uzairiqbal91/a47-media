/**
 * Tests for `<ClientMetadataHeader>` (U9).
 *
 * Covers:
 *   - Display mode renders workspace name + AM chip + last-edited line
 *   - "Edit metadata" toggles to the edit form
 *   - AM <select> includes "Unassigned" + every staff publisher option
 *   - Save calls PATCH /api/clients/[id] with `expected_version` and the
 *     trimmed `primary_beats` array
 *   - 200 response closes edit mode and calls router.refresh()
 *   - 409 response surfaces a toast (we mock `sonner` to capture calls)
 *   - "Open agent workspace" link points at /w/[id]
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

// `vi.hoisted` lets us declare mock state above the `vi.mock` calls (which
// themselves get hoisted above all imports). Without this, the mock factories
// would reference variables that don't yet exist at hoist time.
const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  routerRefresh: vi.fn(),
}))

vi.mock('sonner', () => ({
  toast: { error: mocks.toastError, success: mocks.toastSuccess },
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.routerRefresh, push: vi.fn() }),
}))

import { ClientMetadataHeader } from '@/components/clients/ClientMetadataHeader'
import type { WorkspaceRow } from '@/lib/workspace/workspace-types'

const { toastError, toastSuccess, routerRefresh } = mocks

function makeWorkspace(overrides: Partial<WorkspaceRow> = {}): WorkspaceRow {
  return {
    id: 'workspace-42',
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
    primary_beats: ['AI', 'climate'],
    next_refresh_due: '2026-06-01',
    updated_by: 'edit-1',
    version: 7,
    sample_inputs: [],
    onboarding_status: 'onboarded',
    onboarded_at: null,
    onboarded_by: null,
    content_language: null,
    ...overrides,
  }
}

const STAFF = [
  { id: 'am-1', name: 'Jamie Lee' },
  { id: 'am-2', name: 'Riley Chen' },
]

beforeEach(() => {
  vi.clearAllMocks()
  // Default: every fetch is overridden per-test.
  vi.stubGlobal('fetch', vi.fn())
})

describe('<ClientMetadataHeader> display mode', () => {
  it('renders the workspace name and slug', () => {
    render(
      <ClientMetadataHeader
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    expect(
      screen.getByRole('heading', { name: /acme newsroom/i })
    ).toBeInTheDocument()
    expect(screen.getByText('acme')).toBeInTheDocument()
  })

  it('renders the resolved AM name in the chip strip', () => {
    render(
      <ClientMetadataHeader
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    expect(screen.getByText('Jamie Lee')).toBeInTheDocument()
  })

  it('renders "Unassigned" when amName is null', () => {
    render(
      <ClientMetadataHeader
        workspace={makeWorkspace({ am_user_id: null })}
        amName={null}
        lastEditedByName={null}
        staffPublishers={STAFF}
      />
    )
    expect(screen.getByText('Unassigned')).toBeInTheDocument()
  })

  it('links "Open agent workspace" to /w/[workspaceId]', () => {
    render(
      <ClientMetadataHeader
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    const link = screen.getByRole('link', { name: /open agent workspace/i })
    expect(link).toHaveAttribute('href', '/w/workspace-42')
  })

  it('renders the primary beats as outline badges', () => {
    render(
      <ClientMetadataHeader
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    expect(screen.getByText('AI')).toBeInTheDocument()
    expect(screen.getByText('climate')).toBeInTheDocument()
  })

  it('renders the last-edited line with name', () => {
    // Use a workspace whose editorial_owner_name differs from the last-edited
    // person so we can disambiguate the two "Sam Park"-style cells.
    render(
      <ClientMetadataHeader
        workspace={makeWorkspace({ editorial_owner_name: 'Casey Kim' })}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    expect(screen.getByText(/last edited/i)).toBeInTheDocument()
    // Sam Park is the editor, Casey Kim is the editorial owner.
    expect(screen.getByText('Sam Park')).toBeInTheDocument()
    expect(screen.getByText('Casey Kim')).toBeInTheDocument()
  })
})

describe('<ClientMetadataHeader> edit mode', () => {
  it('toggles into the edit form when "Edit metadata" is clicked', () => {
    render(
      <ClientMetadataHeader
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit metadata/i }))
    expect(screen.getByLabelText('Account manager')).toBeInTheDocument()
    expect(screen.getByLabelText('Editorial owner')).toBeInTheDocument()
    expect(screen.getByLabelText('Primary beats')).toBeInTheDocument()
    expect(screen.getByLabelText('Next refresh due')).toBeInTheDocument()
  })

  it('renders an "Unassigned" option followed by every staff publisher', () => {
    render(
      <ClientMetadataHeader
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit metadata/i }))
    const select = screen.getByLabelText('Account manager') as HTMLSelectElement
    const options = Array.from(select.options).map(o => o.text)
    expect(options[0]).toBe('Unassigned')
    expect(options).toContain('Jamie Lee')
    expect(options).toContain('Riley Chen')
  })

  it('reverts the form on Cancel', () => {
    render(
      <ClientMetadataHeader
        workspace={makeWorkspace({ editorial_owner_name: 'Casey Kim' })}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit metadata/i }))
    fireEvent.change(screen.getByLabelText('Editorial owner'), {
      target: { value: 'New Owner' },
    })
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(screen.queryByLabelText('Editorial owner')).toBeNull()
    // Display mode shows the ORIGINAL editorial-owner chip value.
    expect(screen.getByText('Casey Kim')).toBeInTheDocument()
  })
})

describe('<ClientMetadataHeader> save flow', () => {
  it('PATCHes /api/clients/[id] with the expected_version on save', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      json: async () => ({ workspace: {} }),
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <ClientMetadataHeader
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit metadata/i }))
    fireEvent.change(screen.getByLabelText('Primary beats'), {
      target: { value: 'AI, climate, biotech' },
    })
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledOnce()
    })

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/clients/workspace-42')
    expect(init.method).toBe('PATCH')
    const body = JSON.parse(init.body as string)
    expect(body.expected_version).toBe(7)
    expect(body.primary_beats).toEqual(['AI', 'climate', 'biotech'])

    await waitFor(() => {
      expect(toastSuccess).toHaveBeenCalled()
      expect(routerRefresh).toHaveBeenCalled()
    })
  })

  it('closes edit mode and refreshes on 200', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      json: async () => ({ workspace: {} }),
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <ClientMetadataHeader
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit metadata/i }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      // Edit form is gone — back in display mode.
      expect(screen.queryByLabelText('Account manager')).toBeNull()
      expect(routerRefresh).toHaveBeenCalled()
    })
  })

  it('shows a toast on 409 stale-write response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 409,
      json: async () => ({ error: 'stale', current_version: 8 }),
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <ClientMetadataHeader
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit metadata/i }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(toastError).toHaveBeenCalled()
      const [message] = toastError.mock.calls[0]
      expect(message).toMatch(/another staff member/i)
    })
    // 409 does NOT close the form — the user still has their edits.
    expect(screen.getByLabelText('Account manager')).toBeInTheDocument()
  })

  it('surfaces a generic error toast on non-200/409 responses', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 500,
      json: async () => ({ error: 'Boom' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    render(
      <ClientMetadataHeader
        workspace={makeWorkspace()}
        amName="Jamie Lee"
        lastEditedByName="Sam Park"
        staffPublishers={STAFF}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /edit metadata/i }))
    fireEvent.click(screen.getByRole('button', { name: /^save$/i }))

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith('Boom')
    })
  })
})
