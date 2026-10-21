/**
 * ENG-1255 — the "Who can review" allowlist panel is staff-only.
 *
 * Its route answers 403 to a non-staff session. The config page still renders for the workspace
 * owner, who must not see or edit this field.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/workspace/ChatPreferencesPanel', () => ({
  ChatPreferencesPanel: () => <div data-testid="chat-prefs" />,
}))
vi.mock('@/components/workspace/BillingAccountPanel', () => ({
  BillingAccountPanel: () => <div data-testid="billing-account-panel" />,
}))
vi.mock('@/components/workspace/AllowlistPanel', () => ({
  AllowlistPanel: () => <div data-testid="client-allowlist-panel" />,
}))
vi.mock('@/components/ui/growing-textarea', () => ({
  GrowingTextarea: (props: React.ComponentProps<'textarea'>) => (
    <textarea data-testid="custom-instructions" {...props} />
  ),
}))

const viewer = { isStaffViewer: false }
vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({
    workspace: { id: 'ws-1', agent_config: {} },
    isStaffViewer: viewer.isStaffViewer,
  }),
}))

import WorkspaceConfigPage from '../config/page'

describe('ENG-1255 — allowlist panel visibility', () => {
  beforeEach(() => {
    viewer.isStaffViewer = false
  })

  it('hides the panel from a non-staff workspace owner', () => {
    viewer.isStaffViewer = false
    render(<WorkspaceConfigPage />)
    expect(screen.queryByTestId('client-allowlist-panel')).toBeNull()
  })

  it('renders the panel for staff, after Who pays and before Review', () => {
    viewer.isStaffViewer = true
    render(<WorkspaceConfigPage />)
    const allowlist = screen.getByTestId('client-allowlist-panel')
    const billing = screen.getByTestId('billing-account-panel')
    const review = screen.getByText('Review')
    expect(billing.compareDocumentPosition(allowlist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(allowlist.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('fails closed when the flag is missing entirely', () => {
    ;(viewer as { isStaffViewer: boolean | undefined }).isStaffViewer = undefined as never
    render(<WorkspaceConfigPage />)
    expect(screen.queryByTestId('client-allowlist-panel')).toBeNull()
  })
})
