'use client'

import { motion } from 'motion/react'
import Image from 'next/image'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useReducedMotion } from '@/hooks/useReducedMotion'
import { PrimaryCTA } from './editorial/PrimaryCTA'
import { A47_NEWS_URL } from './editorial/constants'

/**
 * Shows a static screenshot of the live a47news.ai newsroom plus an explicit
 * "Visit the Live Newsroom" button. We deliberately use a still image rather than
 * a live <iframe>: cross-origin framing is unreliable (CSP / flaky network would
 * intermittently leave a blank box), and the button is a clearer call to action.
 * Scales in 0.98→1.0 on scroll (reduced-motion-safe).
 */
export function LiveNewsroom({
  className,
  showVerified = false,
}: {
  className?: string
  showVerified?: boolean
}) {
  const reduced = useReducedMotion()

  const card = (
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
          priority
          sizes="(max-width: 1024px) 100vw, 50vw"
          className="object-cover object-top"
        />
      </div>
      <LiveBadge />
      {showVerified && (
        <motion.span
          className="pointer-events-none absolute right-3 top-3 z-10 inline-flex items-center gap-2 rounded-sm border border-editorial-rule px-3 py-1.5 shadow-[0_12px_30px_-16px_rgba(26,26,26,0.6)] backdrop-blur-sm"
          style={{ backgroundColor: 'rgba(249, 250, 251, 0.95)' }}
          initial={reduced ? false : { opacity: 0, scale: 0.92, y: -6 }}
          whileInView={{ opacity: 1, scale: 1, y: 0 }}
          viewport={{ once: true, margin: '0px 0px -10% 0px' }}
          transition={{ duration: 0.5, ease: [0.2, 0, 0, 1], delay: 0.3 }}
        >
          <span className="grid h-5 w-5 place-items-center rounded-full bg-editorial-teal text-white">
            <Check size={12} strokeWidth={3} aria-hidden />
          </span>
          <span className="flex flex-col leading-tight">
            <span className="font-editorial-sans text-[12px] font-semibold text-editorial-ink">
              Verified across 9 sources
            </span>
            <span className="font-editorial-sans text-[10px] uppercase tracking-[0.14em] text-editorial-teal">
              High confidence
            </span>
          </span>
        </motion.span>
      )}
      <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-editorial-ink/85 px-4 py-2 font-editorial-sans text-[13px] text-white opacity-0 transition-opacity duration-300 group-hover:opacity-100">
        a47news.ai
        <span aria-hidden="true">Visit the live newsroom &rarr;</span>
      </span>
    </a>
  )

  return (
    <div className={cn('flex flex-col items-start gap-6', className)}>
      {reduced ? (
        <div className="w-full">{card}</div>
      ) : (
        <motion.div
          className="w-full"
          initial={{ opacity: 0, scale: 0.98 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true, margin: '0px 0px -10% 0px' }}
          transition={{ duration: 0.6, ease: [0.2, 0, 0, 1] }}
        >
          {card}
        </motion.div>
      )}
      <PrimaryCTA href={A47_NEWS_URL} external>
        Visit the Live Newsroom
      </PrimaryCTA>
    </div>
  )
}

/** Small "Live" badge top-left, with a pulsing rust dot. */
function LiveBadge() {
  return (
    <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-sm bg-editorial-ink/85 px-2.5 py-1 font-editorial-sans text-[11px] font-semibold uppercase tracking-[0.16em] text-white">
      <span className="relative inline-flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-editorial-rust opacity-75" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-editorial-rust" />
      </span>
      Live
    </span>
  )
}
