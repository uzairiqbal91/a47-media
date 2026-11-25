import { redirect } from 'next/navigation'
import { requireClientViewer } from '@/lib/workspace/client-view-gate'
import { createServiceClient } from '@/lib/supabase/server'
import { brandPostingAccounts, listBrandAds, listBrandImages } from '@/lib/workspace/brand-ads'
import { isCreatorSocialPostingEnabled } from '@/lib/social/creator-video-contract'
import { ClientAds } from '@/components/workspace/client-view/ClientAds'

export const dynamic = 'force-dynamic'

/**
 * ENG-2116 — the brand's ads, made in chat: play, download, the ad check, and post to the brand's
 * connected accounts. ENG-2202: also the pictures made in chat for this brand, to view and download.
 * For a customer's own brand only: an invited agency reviewer is sent to Approvals
 * (agency videos are reviewed in Mission Control first). Same gate as the other client-view pages.
 */
export default async function AdsPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  const { capabilities, guestOwnBrand } = await requireClientViewer(workspaceId)
  // requireClientViewer admits a 'none' viewer only on a brand they created themselves.
  if (capabilities.kind !== 'none' && !guestOwnBrand) redirect(`/w/${workspaceId}/approvals`)
  const service = await createServiceClient()
  // ENG-2365: a guest may see their own brand's ads. Posting stays closed to them.
  const canPost = isCreatorSocialPostingEnabled() && !guestOwnBrand
  const [ads, images, accounts] = await Promise.all([
    listBrandAds(service, workspaceId),
    listBrandImages(service, workspaceId),
    canPost ? brandPostingAccounts(service, workspaceId) : Promise.resolve([] as string[]),
  ])
  return <ClientAds workspaceId={workspaceId} ads={ads} images={images} canPost={canPost} connectedPlatforms={accounts} />
}
