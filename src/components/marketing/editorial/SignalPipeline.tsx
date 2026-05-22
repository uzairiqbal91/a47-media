'use client'

import { useRef } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { useGSAP } from '@gsap/react'
import { cn } from '@/lib/utils'
import { AgentMark } from './AgentMark'
import { FadeUpOnScroll } from '../motion'

// Register once, client-only (mirrors motion/pinnedFlow.tsx).
let registered = false
function ensureRegistered() {
  if (!registered && typeof window !== 'undefined') {
    gsap.registerPlugin(useGSAP, ScrollTrigger)
    registered = true
  }
}

const STATIONS = [
  { slug: 'pulse', name: 'Pulse', job: 'Monitors', detail: '400+ sources' },
  { slug: 'verify', name: 'Verify', job: 'Verifies', detail: 'multi-source' },
  { slug: 'canvas', name: 'Canvas', job: 'Writes', detail: 'in your voice' },
  { slug: 'editorial', name: 'Editorial', job: 'Applies', detail: 'your DNA' },
  { slug: 'studio', name: 'Studio', job: 'Produces', detail: 'every format' },
  { slug: 'press', name: 'Press', job: 'Publishes', detail: 'every channel' },
] as const

const FORMATS = [
  'Article',
  'Vertical video',
  'Podcast',
  'Carousel',
  'Newsletter',
  'Alert',
] as const

// 0 -> 12 minutes, formatted MM:SS, for the running signal-to-published clock.
function fmtClock(minutes: number): string {
  const m = Math.floor(minutes)
  const s = Math.floor((minutes - m) * 60)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

/**
 * The Signal Pipeline — the site's centerpiece interaction. One news signal
 * travels through the six agents and fans out into every format, scrubbed by
 * scroll on desktop (GSAP ScrollTrigger pin) and shown as a static vertical
 * sequence on mobile / under reduced motion. The end state is always the full
 * truth, so the section reads correctly even with no JS or no scroll.
 */
export function SignalPipeline({ className }: { className?: string }) {
  ensureRegistered()
  const scene = useRef<HTMLDivElement>(null)
  const dot = useRef<HTMLSpanElement>(null)
  const clock = useRef<HTMLSpanElement>(null)

  useGSAP(
    () => {
      if (typeof window === 'undefined') return
      const mm = gsap.matchMedia()
      // Only the desktop scene is laid out at >=1024px, and we only animate when
      // the visitor hasn't asked for reduced motion. matchMedia reverts the pin
      // automatically when either condition stops matching (a resize across the
      // breakpoint, or an OS reduced-motion toggle), so we never pin the
      // display:none desktop scene on mobile and never strand a half-finished
      // scene. Selectors are scoped to scene.current so a second instance
      // (e.g. on /how-it-works) never animates this one's stations.
      mm.add('(min-width: 1024px) and (prefers-reduced-motion: no-preference)', () => {
        const stations = gsap.utils.toArray<HTMLElement>('[data-station]', scene.current)
        const formats = gsap.utils.toArray<HTMLElement>('[data-format]', scene.current)
        const rail = scene.current?.querySelector('[data-rail-fill]') as HTMLElement | null
        if (stations.length === 0 || !dot.current) return

        // Start state for the animated path — overrides the JSX "complete" resting
        // state (clock 12:00, dot at the last station) that no-JS / reduced-motion
        // visitors see.
        if (clock.current) clock.current.textContent = fmtClock(0)
        gsap.set(stations, { autoAlpha: 0.32 })
        gsap.set(stations[0], { autoAlpha: 1 })
        gsap.set(formats, { autoAlpha: 0.18, y: 10 })
        gsap.set(dot.current, { left: `${(0.5 / STATIONS.length) * 100}%` })
        if (rail) gsap.set(rail, { scaleX: 0, transformOrigin: 'left center' })

        const clockObj = { t: 0 }
        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: scene.current,
            start: 'top top',
            end: '+=200%',
            scrub: 0.6,
            pin: true,
            anticipatePin: 1,
          },
        })

        // The clock runs across the whole travel (duration spans every station,
        // not the GSAP default 0.5, so it counts steadily to 12:00 rather than
        // snapping there in the first fraction of the scrub).
        tl.to(
          clockObj,
          {
            t: 12,
            duration: STATIONS.length,
            ease: 'none',
            onUpdate: () => {
              if (clock.current) clock.current.textContent = fmtClock(clockObj.t)
            },
          },
          0,
        )

        // The signal travels station to station, lighting each as it arrives.
        stations.forEach((station, i) => {
          const at = i * 1
          const leftPct = ((i + 0.5) / STATIONS.length) * 100
          tl.to(dot.current, { left: `${leftPct}%`, ease: 'none' }, at)
          if (rail) tl.to(rail, { scaleX: (i + 0.5) / STATIONS.length, ease: 'none' }, at)
          tl.to(station, { autoAlpha: 1, ease: 'power1.out' }, at)
        })

        // Payoff: every format lands.
        tl.to(formats, { autoAlpha: 1, y: 0, stagger: 0.12, ease: 'power2.out' }, '>-0.2')
      })
    },
    { scope: scene, dependencies: [] },
  )

  return (
    <div className={cn('relative', className)}>
      {/* DESKTOP: pinned, scroll-scrubbed scene */}
      <div
        ref={scene}
        className="relative hidden min-h-screen flex-col justify-center gap-14 py-20 lg:flex"
      >
        <div className="flex items-end justify-between gap-6">
          <div className="flex flex-col gap-3">
            <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.2em] text-editorial-rust">
              One signal in. Every format out.
            </p>
            <h2 className="max-w-2xl font-editorial-serif text-[40px] font-medium leading-[1.05] tracking-[-0.01em] text-editorial-ink">
              Source to published, in twelve minutes.
            </h2>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            <span
              ref={clock}
              className="font-editorial-serif text-5xl font-medium tabular-nums text-editorial-ink"
            >
              12:00
            </span>
            <span className="font-editorial-sans text-xs uppercase tracking-[0.16em] text-editorial-muted">
              signal to published
            </span>
          </div>
        </div>

        {/* The rail + six stations */}
        <div className="relative">
          {/* rail track */}
          <div className="absolute left-0 right-0 top-8 h-px bg-editorial-rule" aria-hidden="true" />
          <div
            data-rail-fill
            className="absolute left-0 right-0 top-8 h-px origin-left bg-editorial-rust"
            aria-hidden="true"
          />
          {/* traveling signal */}
          <span
            ref={dot}
            style={{ left: `${(5.5 / STATIONS.length) * 100}%` }}
            className="absolute top-8 z-10 -ml-1.5 -mt-1.5 h-3 w-3 rounded-full bg-editorial-rust shadow-[0_0_0_4px_var(--editorial-bg)]"
            aria-hidden="true"
          />
          <ol className="relative grid grid-cols-6 gap-3">
            {STATIONS.map((s) => (
              <li key={s.slug} data-station className="flex flex-col items-center gap-3 text-center">
                <span className="relative grid h-16 w-16 place-items-center rounded-full border border-editorial-rule bg-editorial-bg">
                  <AgentMark slug={s.slug} name={s.name} className="w-9" />
                </span>
                <span className="flex flex-col gap-0.5">
                  <span className="font-editorial-serif text-lg leading-none text-editorial-ink">
                    {s.name}
                  </span>
                  <span className="font-editorial-sans text-[13px] font-medium text-editorial-rust">
                    {s.job}
                  </span>
                  <span className="font-editorial-sans text-xs text-editorial-muted">
                    {s.detail}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        </div>

        {/* The formats payoff */}
        <div className="flex flex-col gap-4">
          <p className="font-editorial-sans text-sm text-editorial-muted">
            The same verified story, delivered as:
          </p>
          <ul className="flex flex-wrap gap-2.5">
            {FORMATS.map((f) => (
              <li
                key={f}
                data-format
                className="rounded-sm border border-editorial-rule bg-editorial-callout px-4 py-2 font-editorial-sans text-sm font-medium text-editorial-ink"
              >
                {f}
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* MOBILE / reduced-motion: static vertical sequence */}
      <div className="flex flex-col lg:hidden">
        <div className="mb-8 flex items-baseline justify-between gap-4">
          <h2 className="font-editorial-serif text-[30px] font-medium leading-[1.08] tracking-[-0.01em] text-editorial-ink">
            Source to published, in twelve minutes.
          </h2>
          <span className="shrink-0 font-editorial-serif text-2xl font-medium tabular-nums text-editorial-rust">
            12:00
          </span>
        </div>
        <ol className="relative flex flex-col gap-6 border-l border-editorial-rule pl-6">
          {STATIONS.map((s) => (
            <li key={s.slug} className="relative">
              <span className="absolute -left-[31px] top-1.5 h-2.5 w-2.5 rounded-full bg-editorial-rust ring-4 ring-editorial-bg" aria-hidden="true" />
              <FadeUpOnScroll className="flex items-center gap-4">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-editorial-rule bg-editorial-bg">
                  <AgentMark slug={s.slug} name={s.name} className="w-7" />
                </span>
                <span className="flex flex-col">
                  <span className="font-editorial-serif text-lg leading-tight text-editorial-ink">
                    {s.name} <span className="text-editorial-rust">{s.job.toLowerCase()}</span>
                  </span>
                  <span className="font-editorial-sans text-sm text-editorial-muted">
                    {s.detail}
                  </span>
                </span>
              </FadeUpOnScroll>
            </li>
          ))}
        </ol>
        <div className="mt-8 flex flex-col gap-3">
          <p className="font-editorial-sans text-sm text-editorial-muted">
            The same verified story, delivered as:
          </p>
          <ul className="flex flex-wrap gap-2">
            {FORMATS.map((f) => (
              <li
                key={f}
                className="rounded-sm border border-editorial-rule bg-editorial-callout px-3 py-1.5 font-editorial-sans text-[13px] font-medium text-editorial-ink"
              >
                {f}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}
