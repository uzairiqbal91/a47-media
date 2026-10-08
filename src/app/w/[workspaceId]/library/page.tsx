import { redirectClientViewer } from '@/lib/workspace/client-view-gate'
import WorkspaceLibraryPage from './WorkspaceLibraryPage'

// ENG-1073 — invited clients review in Approvals; staff and owners keep the Content Library.
export default async function LibraryPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  await redirectClientViewer(workspaceId, 'approvals')
  return <WorkspaceLibraryPage />
}
