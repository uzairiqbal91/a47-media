import { notFound } from 'next/navigation'
import { PreviewAutomations } from '@/components/mission-control/preview/PreviewAutomations'
import { getPreviewClient } from '@/lib/mission-control/preview/fixtures'

export default async function PreviewAutomationsPage({ params }: { params: Promise<{ clientSlug: string }> }) {
  const { clientSlug } = await params
  const client = getPreviewClient(clientSlug)
  if (!client) notFound()
  return <PreviewAutomations clientSlug={client.slug} />
}
