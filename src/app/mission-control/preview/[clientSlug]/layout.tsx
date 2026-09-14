import { notFound } from 'next/navigation'
import { PreviewClientHeader } from '@/components/mission-control/preview/PreviewClientHeader'
import { PreviewClientTabs } from '@/components/mission-control/preview/PreviewClientTabs'
import { getPreviewClient } from '@/lib/mission-control/preview/fixtures'

export default async function PreviewClientLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ clientSlug: string }>
}) {
  const { clientSlug } = await params
  const client = getPreviewClient(clientSlug)
  if (!client) notFound()

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <PreviewClientHeader client={client} />
      <PreviewClientTabs clientSlug={client.slug} />
      {children}
    </div>
  )
}
