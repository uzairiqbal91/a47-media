import { redirect } from 'next/navigation'
import { requireClientViewer } from '@/lib/workspace/client-view-gate'
import { createServiceClient } from '@/lib/supabase/server'
import { brandPostingAccounts, listBrandAds } from '@/lib/workspace/brand-ads'
import { isCreatorSocialPostingEnabled } from '@/lib/social/creator-video-contract'
import { ClientAds } from '@/components/workspace/client-view/ClientAds'

export const dynamic = 'force-dynamic'

/**
 * ENG-2116 — the brand's ads, made in chat: play, download, the ad check, and post to the brand's
 * connected accounts. For a customer's own brand only: an invited agency reviewer is sent to Approvals
 * (agency videos are reviewed in Mission Control first). Same gate as the other client-view pages.
 */
export default async function AdsPage({ params }: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await params
  const { capabilities } = await requireClientViewer(workspaceId)
  // requireClientViewer admits a 'none' viewer only on a brand they created themselves.
  if (capabilities.kind !== 'none') redirect(`/w/${workspaceId}/approvals`)
  const service = await createServiceClient()
  const canPost = isCreatorSocialPostingEnabled()
  const [ads, accounts] = await Promise.all([
    listBrandAds(service, workspaceId),
    canPost ? brandPostingAccounts(service, workspaceId) : Promise.resolve([] as string[]),
  ])
  return <ClientAds workspaceId={workspaceId} ads={ads} canPost={canPost} connectedPlatforms={accounts} />
}
