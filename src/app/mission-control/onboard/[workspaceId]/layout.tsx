import type { ReactNode } from 'react'
import { workspaceWorkbenchMetadata } from '@/lib/workspace/workbench-title'

export async function generateMetadata({
  params,
}: {
  params: Promise<{ workspaceId: string }>
}) {
  const { workspaceId } = await params
  return workspaceWorkbenchMetadata(workspaceId)
}

export default function MissionControlClientLayout({
  children,
}: {
  children: ReactNode
}) {
  return children
}
