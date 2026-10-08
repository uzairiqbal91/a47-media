import { Suspense } from 'react'
import { requireClientViewer } from '@/lib/workspace/client-view-gate'
import { ClientPostScreen } from '@/components/workspace/client-view/ClientPostScreen'

// ENG-1073 — invited clients only. The detail API gates the piece itself.
export default async function ApprovalPiecePage({
  params,
}: {
  params: Promise<{ workspaceId: string; pieceId: string }>
}) {
  const { workspaceId, pieceId } = await params
  await requireClientViewer(workspaceId)
  return (
    <Suspense fallback={null}>
      <ClientPostScreen pieceId={pieceId} />
    </Suspense>
  )
}
