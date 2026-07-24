import { WorkspaceConnectors } from '@/components/workspace/WorkspaceConnectors'

/**
 * Per-client Connectors tab. The workspace layout already resolves + authorizes
 * the workspace (owner fast-path or verified is_staff service lookup) and
 * provides it via WorkspaceProvider, so this page only mounts the client UI.
 */
export default function WorkspaceConnectorsPage() {
  return <WorkspaceConnectors />
}
