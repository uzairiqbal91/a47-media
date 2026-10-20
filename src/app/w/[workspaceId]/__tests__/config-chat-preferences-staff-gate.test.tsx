/**
 * ENG-1496: the Memory card is for every desk user.
 *
 * ENG-387 hid it because the routes were staff-only and an owner would 403. Those routes now
 * resolve the workspace actor and filter every read and remove to that workspace. "Check all
 * chats" stays staff-only inside the panel.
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

describe('ENG-1496 desk-habits panel visibility', () => {
  beforeEach(() => {
    viewer.isStaffViewer = false
  })

  it('shows the panel to a non-staff workspace owner', () => {
    viewer.isStaffViewer = false
    render(<WorkspaceConfigPage />)
    expect(screen.getByTestId('chat-prefs')).toBeInTheDocument()
  })

  it('still renders the panel for staff', () => {
    viewer.isStaffViewer = true
    render(<WorkspaceConfigPage />)
    expect(screen.getByTestId('chat-prefs')).toBeInTheDocument()
  })

  it('still renders the panel when the staff flag is missing', () => {
    ;(viewer as { isStaffViewer: boolean | undefined }).isStaffViewer = undefined as never
    render(<WorkspaceConfigPage />)
    expect(screen.getByTestId('chat-prefs')).toBeInTheDocument()
  })
})
