import { notFound } from 'next/navigation'
import { PreviewContent } from '@/components/mission-control/preview/PreviewContent'
import { getPreviewClient } from '@/lib/mission-control/preview/fixtures'

export default async function PreviewContentPage({ params }: { params: Promise<{ clientSlug: string }> }) {
  const { clientSlug } = await params
  const client = getPreviewClient(clientSlug)
  if (!client) notFound()
  return <PreviewContent clientSlug={client.slug} />
}
