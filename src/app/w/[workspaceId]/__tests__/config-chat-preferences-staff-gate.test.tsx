/**
 * ENG-387 — the "How this desk likes to work" panel is staff-only.
 *
 * Every route the panel calls (`/api/clients/[workspaceId]/chat-preferences` and its `[id]` / `nap`
 * siblings) answers `staffSessionErrorResponse` to a non-staff session. The config page, meanwhile,
 * renders for the workspace OWNER — admitted by the layout's owner-bound RLS fast path — and owners
 * are frequently not staff. Before this gate an owner was shown a panel describing their own desk
 * whose every read and every edit 403s.
 *
 * Both directions are pinned here on purpose. A test that only asserted the panel is hidden would
 * still pass if the gate were `false &&` — i.e. if the panel had been deleted for everyone — and a
 * test that only asserted it renders would not catch the bug this ticket exists for.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/workspace/ChatPreferencesPanel', () => ({
  ChatPreferencesPanel: () => <div data-testid="chat-prefs" />,
}))
vi.mock('@/components/workspace/AllowlistPanel', () => ({
  AllowlistPanel: () => <div data-testid="client-allowlist-panel" />,
}))
vi.mock('@/components/workspace/BillingAccountPanel', () => ({
  BillingAccountPanel: () => <div data-testid="billing-account-panel" />,
}))
vi.mock('@/components/ui/growing-textarea', () => ({
  GrowingTextarea: (props: React.ComponentProps<'textarea'>) => (
    <textarea data-testid="custom-instructions" {...props} />
  ),
}))

// Mutable so one module mock can serve both viewers; the page reads it fresh on each render.
const viewer = { isStaffViewer: false }
vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', agent_config: {} },
    isStaffViewer: viewer.isStaffViewer,
  }),
}))

import WorkspaceConfigPage from '../config/page'

describe('ENG-387 — desk-habits panel visibility', () => {
  beforeEach(() => {
    viewer.isStaffViewer = false
  })

  it('hides the panel from a non-staff workspace owner, whose every call to it would 403', () => {
    viewer.isStaffViewer = false
    render(<WorkspaceConfigPage />)
    expect(screen.queryByTestId('chat-prefs')).toBeNull()
  })

  it('still renders the panel for staff, who can actually use it', () => {
    viewer.isStaffViewer = true
    render(<WorkspaceConfigPage />)
    expect(screen.getByTestId('chat-prefs')).toBeInTheDocument()
  })

  it('fails closed when the flag is missing entirely', () => {
    // A forgotten call site must not leak staff-only UI. `isStaffViewer` is a required boolean on
    // the context type, so this is the runtime backstop for a render site that slips past the types.
    ;(viewer as { isStaffViewer: boolean | undefined }).isStaffViewer = undefined as never
    render(<WorkspaceConfigPage />)
    expect(screen.queryByTestId('chat-prefs')).toBeNull()
  })
})
