import { WorkspaceConnectors } from '@/components/workspace/WorkspaceConnectors'
import { DesktopOnly } from '@/components/workspace/DesktopOnly'

export default async function WorkspaceConnectorsPage({
  params,
}: {
  params: Promise<{ workspaceId: string }>
}) {
  const { workspaceId } = await params
  return (
    <DesktopOnly
      title="Connectors need a bigger screen"
      body="Connecting a publishing account opens an approval window from the other service, and you should be able to read what it is asking for before you agree. That belongs on a screen where the whole request fits."
      resumeHref={`/w/${workspaceId}/connectors`}
    >
      <WorkspaceConnectors />
    </DesktopOnly>
  )
}
