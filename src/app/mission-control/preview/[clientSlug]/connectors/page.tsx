import { notFound } from 'next/navigation'
import { PreviewConnectors } from '@/components/mission-control/preview/PreviewConnectors'
import { getPreviewClient } from '@/lib/mission-control/preview/fixtures'

export default async function PreviewConnectorsPage({ params }: { params: Promise<{ clientSlug: string }> }) {
  const { clientSlug } = await params
  const client = getPreviewClient(clientSlug)
  if (!client) notFound()
  return <PreviewConnectors clientSlug={client.slug} />
}
