import { notFound } from 'next/navigation'
import { PreviewBrand } from '@/components/mission-control/preview/PreviewBrand'
import { getPreviewClient } from '@/lib/mission-control/preview/fixtures'

export default async function PreviewBrandPage({ params }: { params: Promise<{ clientSlug: string }> }) {
  const { clientSlug } = await params
  const client = getPreviewClient(clientSlug)
  if (!client) notFound()
  return <PreviewBrand clientSlug={client.slug} />
}
