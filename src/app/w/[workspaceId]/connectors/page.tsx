import { WorkspaceConnectors } from '@/components/workspace/WorkspaceConnectors'
import { DesktopOnly } from '@/components/workspace/DesktopOnly'
import { redirectClientViewer } from '@/lib/workspace/client-view-gate'

export default async function WorkspaceConnectorsPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { workspaceId } = await params
  // ENG-1073 — invited clients manage channels on the client page. The query is kept so an OAuth
  // return (`?instagram=connected`, `?error=…`) still reaches the page that shows its result.
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, v)
  }
  await redirectClientViewer(workspaceId, 'channels', query.size ? `?${query.toString()}` : '')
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
