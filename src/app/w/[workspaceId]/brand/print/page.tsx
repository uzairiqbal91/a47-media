import { notFound, redirect } from 'next/navigation'

import { createClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { loadBrandBook } from '@/lib/clients/brand-book'
import { brandStylesSummary, loadBrandSoundSummary, loadVideoStyleNames } from '@/lib/clients/brand-setup-summary'
import { PrintableBrandBook } from '@/components/workspace/brand/PrintableBrandBook'

/**
 * `/w/[workspaceId]/brand/print` — ENG-421 U9 (R25 · KD8, KTD8).
 *
 * The Brand Book as a designed, paginated document. `?print=1` opens the browser dialog on load,
 * which is what the Book's "Download PDF" button does.
 *
 * ─── Gated exactly like the tab it prints ───
 *
 * Same gate as the Brand Setup tab: owner, staff, or allowlisted. A print route is a data-export
 * route wearing different clothes, and giving it a laxer gate than the surface it mirrors is how an
 * export becomes the way around a permission.
 *
 * ─── It inherits the workspace layout's liveness redirect, and that is not an oversight ───
 *
 * This route sits under `/w/[workspaceId]`, whose layout bounces any workspace that fails
 * `isWorkspaceUnlocked` to onboarding. So a client mid-onboarding cannot reach it. An earlier
 * revision of this docblock claimed the opposite; it was describing an intention, not the code.
 *
 * That is the right behaviour for now: a Brand Book printed before the receipt has been read would
 * be a document about a client nobody has signed off, handed to that client. If printing a partial
 * book becomes a real need, it needs a route outside this layout — not a weaker gate on this one.
 *
 * `live` is still computed and passed, because the Book's own copy differs by it and the print
 * edition should read the same as the screen it mirrors.
 */

export const dynamic = 'force-dynamic'

type Props = {
  params: Promise<{ workspaceId: string }>
  searchParams: Promise<{ print?: string }>
}

export default async function BrandBookPrintPage({ params, searchParams }: Props) {
  const { workspaceId } = await params
  const { print } = await searchParams

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const actor = await resolveWorkspaceActor(workspaceId, user.id)
  if (!actor.ok) notFound()

  // ENG-1332 — the Identity and Styles chapters name the narrator and the styles in use.
  const [data, sound, videoStyles] = await Promise.all([
    loadBrandBook(actor.client, {
      workspaceId,
      workspaceName: actor.workspace.name,
      live: isWorkspaceUnlocked(actor.workspace.onboarding_status),
    }),
    loadBrandSoundSummary(actor.client, workspaceId),
    loadVideoStyleNames(actor.client, workspaceId),
  ])

  return (
    <PrintableBrandBook
      data={data}
      narrator={!sound ? undefined : sound.clonedVoice
        ? sound.clonedVoice.status === 'ready' ? sound.clonedVoice.name : `${sound.clonedVoice.name} (not ready yet, so the default narrator reads until it is)`
        : sound.narrationVoice?.name ?? null}
      styles={brandStylesSummary(videoStyles, data.visualIdentity)}
      autoPrint={print === '1'}
      generatedAt={new Date().toISOString()}
    />
  )
}
