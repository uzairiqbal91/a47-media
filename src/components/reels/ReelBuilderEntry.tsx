'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { DesktopHandoffScreen } from '@/components/dashboard/DesktopHandoffScreen'
import { useViewport } from '@/hooks/useIsPhoneViewport'

/**
 * `/dashboard/reels/new` — the builder's own address (ENG-303 U13).
 *
 * On a phone it is the hand-off, and the builder never mounts. On desktop it is a
 * redirect back to `/dashboard/reels`, where the builder rail lives beside the list
 * exactly as it always has — so desktop behaviour is unchanged and this route is only
 * ever reached from the phone list's "New reel" button.
 */
export function ReelBuilderEntry() {
  const { isPhone, isResolved } = useViewport()
  const router = useRouter()

  useEffect(() => {
    // Only once the viewport is actually known — redirecting on the unresolved default
    // would bounce every phone user straight back to the list they came from.
    if (isResolved && !isPhone) router.replace('/dashboard/reels')
  }, [isPhone, isResolved, router])

  if (!isResolved) {
    return <div className="py-16 text-center text-sm text-muted-foreground">Loading…</div>
  }

  if (!isPhone) {
    return (
      <div className="py-12 text-center text-sm text-muted-foreground">
        Opening the reel builder…
      </div>
    )
  }

  return (
    <DesktopHandoffScreen
      title="Building a reel needs a computer"
      body={
        <>
          <p>
            The reel builder is a long form — uploads, an avatar, a voice, a script and a
            music bed — laid out as a fixed side rail. It is built for a mouse.
          </p>
          <p className="mt-2">
            {/* KTD6 / KD3 — be honest about what "later" means here. Unlike Story Studio,
                a bigger screen is not the whole story: the final stitch runs on the
                user's own machine with ffmpeg, and no server-side render exists. */}
            Finishing a reel also needs your own machine: A47 generates the presenter clip,
            the voiceover and the b-roll, and the final stitch runs locally with ffmpeg.
            There is no server-side render on any platform yet.
          </p>
        </>
      }
      resumeHref="/dashboard/reels"
      copyLabel="Copy link to the reel builder"
      footer={
        <Link
          href="/dashboard/reels"
          className="text-sm font-medium text-primary underline underline-offset-4"
        >
          Back to my reels
        </Link>
      }
    />
  )
}
