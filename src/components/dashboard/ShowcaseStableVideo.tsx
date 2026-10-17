'use client'

import { useState, type VideoHTMLAttributes } from 'react'

/** Signed links last an hour. Swap to a fresh one a little before that. */
const REFRESH_AFTER_MS = 45 * 60 * 1000

function withoutQuery(url: string): string {
  const i = url.indexOf('?')
  return i === -1 ? url : url.slice(0, i)
}

/**
 * The review page polls with router.refresh() while work is running, and each
 * refresh signs every storage URL again with a new token. A changed `src`
 * makes the browser reload the video, so keep the first signed URL while it
 * still points at the same file and has not neared expiry.
 */
export function ShowcaseStableVideo({ src, ...video }: Omit<VideoHTMLAttributes<HTMLVideoElement>, 'src'> & { src: string }) {
  const [current, setCurrent] = useState(() => ({ src, signedAt: Date.now() }))

  if (
    current.src !== src &&
    (withoutQuery(current.src) !== withoutQuery(src) || Date.now() - current.signedAt > REFRESH_AFTER_MS)
  ) {
    setCurrent({ src, signedAt: Date.now() })
  }

  return <video controls preload="metadata" {...video} src={current.src} />
}
