'use client'

/**
 * /w/[workspaceId]/today/setup — ENG-538 (ENG-529 U7).
 *
 * "Set up my newsroom": the once-per-workspace interview that produces the daily editorial routine,
 * and the same screen the Today page's "Routine settings" link opens pre-filled afterwards. There is
 * one routine per workspace (UNIQUE `client_workspace_id`), so saving updates rather than creates.
 *
 * The page is a thin shell on purpose. `RoutineSetupFlow` owns the whole flow so the wizard can be
 * mounted in a test without a Next.js route, and the viewport gate lives inside it beside the state
 * it protects.
 *
 * This route deliberately adds NOTHING under `today/page.tsx` and does not touch `WorkspaceTabs` —
 * the Today page and its tab entry belong to U3 (ENG-533).
 */

import { RoutineSetupFlow } from '@/components/editorial/RoutineSetupFlow'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'

export default function RoutineSetupPage() {
  const { workspace } = useWorkspace()
  return <RoutineSetupFlow workspaceId={workspace.id} workspaceName={workspace.name} />
}
