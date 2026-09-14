import { notFound } from 'next/navigation'
import { PreviewToday } from '@/components/mission-control/preview/PreviewToday'
import { getPreviewClient } from '@/lib/mission-control/preview/fixtures'

export default async function PreviewTodayPage({ params }: { params: Promise<{ clientSlug: string }> }) {
  const { clientSlug } = await params
  const client = getPreviewClient(clientSlug)
  if (!client) notFound()
  return <PreviewToday clientSlug={client.slug} />
}
