import { Suspense } from 'react'
import { requireClientViewer } from '@/lib/workspace/client-view-gate'
import { ClientChannels } from '@/components/workspace/client-view/ClientChannels'

// ENG-1073 — invited clients only. Connecting uses the workspace connectors API (ENG-1017).
export default async function ChannelsPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  await requireClientViewer(workspaceId)
  return (
    <Suspense fallback={null}>
      <ClientChannels />
    </Suspense>
  )
}
