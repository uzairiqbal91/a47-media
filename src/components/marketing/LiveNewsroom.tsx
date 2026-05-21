'use client'

import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import Image from 'next/image'
import { A47_NEWS_URL } from './editorial/constants'

// If the live iframe hasn't loaded within this window, fall back to the static
// "visit" card so the section never shows a blank white box on a flaky network
// or a framing block (CSP is not enforced in `next dev` — verify on preview).
const LOAD_TIMEOUT_MS = 5000

/**
 * Embeds the live a47news.ai newsroom on desktop (≥1024px) as a lazy, sandboxed,
 * pointer-events-disabled iframe wrapped in an external link, with a pulsing LIVE
 * badge. On mobile, or on iframe error/timeout, renders a static "visit the live
 * newsroom" card instead. Scales in 0.98→1.0 on scroll (reduced-motion-safe).
 */
export function LiveNewsroom({ className }: { className?: string }) {
  const reduced = useReducedMotion()
  const [isDesktop, setIsDesktop] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const mql = window.matchMedia('(min-width: 1024px)')
    setIsDesktop(mql.matches)
    const handler = (e: MediaQueryListEvent) => setIsDesktop(e.matches)
    mql.addEventListener('change', handler)
    return () => mql.removeEventListener('change', handler)
  }, [])

  useEffect(() => {
    if (!isDesktop || loaded || failed) return
    timeoutRef.current = setTimeout(() => setFailed(true), LOAD_TIMEOUT_MS)
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current)
    }
  }, [isDesktop, loaded, failed])

  const showIframe = isDesktop && !failed

  const content = showIframe ? (
    <a
      href={A47_NEWS_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Open the live A47 News newsroom in a new tab"
      className="group relative block overflow-hidden rounded-sm border border-editorial-rule focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-editorial-rust focus-visible:ring-offset-2 focus-visible:ring-offset-editorial-bg"
    >
      <div className="pointer-events-none aspect-[16/10] w-full bg-editorial-callout">
        <iframe
          src={A47_NEWS_URL}
          title="A47 News — the live newsroom"
          loading="lazy"
          sandbox="allow-scripts allow-same-origin"
          tabIndex={-1}
          onLoad={() => {
            setLoaded(true)
            if (timeoutRef.current) clearTimeout(timeoutRef.current)
          }}
          onError={() => setFailed(true)}
          className="pointer-events-none h-full w-full border-0"
        />
      </div>
      <LiveBadge live />
      <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-editorial-ink/85 px-4 py-2 font-editorial-sans text-[13px] text-white opacity-0 transition-opacity duration-300 group-hover:opacity-100">
        a47news.ai
        <span aria-hidden="true">Visit the live newsroom &rarr;</span>
      </span>
    </a>
  ) : (
    <a
      href={A47_NEWS_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Visit the live A47 News newsroom in a new tab"
      className="group relative block overflow-hidden rounded-sm border border-editorial-rule focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-editorial-rust focus-visible:ring-offset-2 focus-visible:ring-offset-editorial-bg"
    >
      <div className="relative aspect-[16/10] w-full bg-editorial-callout">
        <Image
          src="/marketing/agentic-newstoom/a47news-live.jpg"
          alt="The live A47 News newsroom at a47news.ai, showing verified multi-source stories across world, politics, and business"
          fill
          sizes="(max-width: 1024px) 100vw, 50vw"
          className="object-cover object-top"
        />
      </div>
      <LiveBadge live={!failed} />
      <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-editorial-ink/85 px-4 py-2 font-editorial-sans text-[13px] text-white opacity-0 transition-opacity duration-300 group-hover:opacity-100">
        a47news.ai
        <span aria-hidden="true">Visit the live newsroom &rarr;</span>
      </span>
    </a>
  )

  if (reduced) {
    return <div className={className}>{content}</div>
  }

  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, scale: 0.98 }}
      whileInView={{ opacity: 1, scale: 1 }}
      viewport={{ once: true, margin: '0px 0px -10% 0px' }}
      transition={{ duration: 0.6, ease: [0.2, 0, 0, 1] }}
    >
      {content}
    </motion.div>
  )
}

/** Small badge top-left. Dot pulses when live, sits still on the fallback. */
function LiveBadge({ live }: { live: boolean }) {
  return (
    <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-sm bg-editorial-ink/85 px-2.5 py-1 font-editorial-sans text-[11px] font-semibold uppercase tracking-[0.16em] text-white">
      <span className="relative inline-flex h-1.5 w-1.5">
        {live ? (
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-editorial-rust opacity-75" />
        ) : null}
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-editorial-rust" />
      </span>
      {live ? 'Live' : 'a47news.ai'}
    </span>
  )
}
