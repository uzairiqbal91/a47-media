import type { ReactNode } from 'react'
import { WorkspacePageTitle } from '../WorkspacePage'

/** Page title for the client view: Fraunces, no subtitle (Fish, 5 Oct). ENG-1722: the staff tabs share it. */
export function ClientPageTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return <WorkspacePageTitle actions={actions}>{children}</WorkspacePageTitle>
}
