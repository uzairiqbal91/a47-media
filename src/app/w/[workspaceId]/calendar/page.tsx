import { Suspense } from 'react'
import { requireClientViewer } from '@/lib/workspace/client-view-gate'
import { ClientCalendar } from '@/components/workspace/client-view/ClientCalendar'

// ENG-1073 — invited clients only.
export default async function CalendarPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  await requireClientViewer(workspaceId)
  return (
    <Suspense fallback={null}>
      <ClientCalendar />
    </Suspense>
  )
}
