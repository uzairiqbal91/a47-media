import { Suspense } from 'react'
import { requireClientViewer } from '@/lib/workspace/client-view-gate'
import { ClientApprovals } from '@/components/workspace/client-view/ClientApprovals'

// ENG-1073 — invited clients only. Staff and owners are sent back to the workspace view.
export default async function ApprovalsPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  await requireClientViewer(workspaceId)
  return (
    <Suspense fallback={null}>
      <ClientApprovals />
    </Suspense>
  )
}
