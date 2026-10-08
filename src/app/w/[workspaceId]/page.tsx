import { redirectClientViewer } from '@/lib/workspace/client-view-gate'
import WorkspaceChatFeedPage from './WorkspaceChatFeedPage'

// ENG-1073 — invited clients land on Approvals; staff and owners keep Chat + Feed.
export default async function WorkspacePage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  await redirectClientViewer(workspaceId, 'approvals')
  return <WorkspaceChatFeedPage />
}
