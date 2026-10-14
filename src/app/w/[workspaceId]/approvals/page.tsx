import type { Metadata } from 'next'
import { Suspense } from 'react'
import { approvalsDocumentTitle } from '@/components/workspace/client-view/approvals-page-title'
import { ClientApprovals } from '@/components/workspace/client-view/ClientApprovals'
import { requireClientViewer } from '@/lib/workspace/client-view-gate'

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>
}): Promise<Metadata> {
  const { tab } = await searchParams
  return { title: { absolute: approvalsDocumentTitle(tab) } }
}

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
