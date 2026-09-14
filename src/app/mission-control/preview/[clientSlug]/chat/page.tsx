import { notFound } from 'next/navigation'
import { getPreviewClient } from '@/lib/mission-control/preview/fixtures'
import { PreviewAgentChat } from '@/components/mission-control/preview/PreviewAgentChat'

export default async function PreviewChatPage({ params }: { params: Promise<{ clientSlug: string }> }) {
  const { clientSlug } = await params
  const client = getPreviewClient(clientSlug)
  if (!client) notFound()
  return <PreviewAgentChat clientSlug={client.slug} />
}
