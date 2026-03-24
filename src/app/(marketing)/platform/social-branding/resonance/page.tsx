'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

function AnimatedCounter({ target, suffix = '', prefix = '' }: { target: number; suffix?: string; prefix?: string }) {
  const [count, setCount] = useState(0)
  const ref = useRef<HTMLSpanElement>(null)
  const hasAnimated = useRef(false)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !hasAnimated.current) {
          hasAnimated.current = true
          const duration = 2000
          const start = performance.now()
          const animate = (now: number) => {
            const elapsed = now - start
            const progress = Math.min(elapsed / duration, 1)
            const eased = 1 - Math.pow(1 - progress, 3)
            setCount(Math.round(eased * target))
            if (progress < 1) requestAnimationFrame(animate)
          }
          requestAnimationFrame(animate)
        }
      },
      { threshold: 0.3 }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [target])

  return (
    <span ref={ref}>
      {prefix}{count.toLocaleString()}{suffix}
    </span>
  )
}

const platforms = [
  { name: 'LinkedIn', icon: '/marketing/platform/resonance/icon-linkedin.svg' },
  { name: 'X/Twitter', icon: '/marketing/platform/resonance/icon-twitter.svg' },
  { name: 'Instagram', icon: '/marketing/platform/resonance/icon-instagram.svg' },
  { name: 'Facebook', icon: '/marketing/platform/resonance/icon-facebook.svg' },
  { name: 'YouTube', icon: '/marketing/platform/resonance/icon-youtube.svg' },
  { name: 'TikTok', icon: '/marketing/platform/resonance/icon-tiktok.svg' },
]

export default function ResonancePage() {
  return (
    <div className="bg-[#FAFAFC]">
      {/* ── Hero ── */}
      <section className="bg-[#FFEEED]">
        <div className="mx-auto max-w-[1571px] px-[100px] pt-[81px] pb-[80px]">
          <div className="flex items-start gap-[116px]">
            <div className="w-[721px] shrink-0">
              <span className="inline-block rounded-full bg-[#FFB3B0] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E]">
                Resonance
              </span>

              <h1 className="mt-[32px] font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.7664px] text-black">
                Publish everywhere.
                <br />
                Touch nothing.
              </h1>

              <p className="mt-[32px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
                Resonance takes content from Canvas and distributes it across
                every channel. Correctly formatted, correctly sized, on
                schedule. One click. Every platform.
              </p>

              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            <div className="relative h-[412px] w-[621px] shrink-0 overflow-hidden rounded-[10px]">
              <Image
                src="/marketing/platform/resonance/hero-image.png"
                alt="Resonance social distribution dashboard"
                fill
                className="object-cover"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── Platform Icons ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
          Every channel. One click.
        </h2>

        <div className="mt-[48px] flex items-start justify-center gap-[48px]">
          {platforms.map((p) => (
            <div key={p.name} className="flex flex-col items-center gap-[12px]">
              <div className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-[#FFEEED] p-[8px]">
                <Image
                  src={p.icon}
                  alt={p.name}
                  width={40}
                  height={40}
                  className="h-[40px] w-[40px]"
                />
              </div>
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#12122E]">
                {p.name}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* ── Formatted for every platform ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="w-[592px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Formatted for every platform automatically
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Instagram gets square images. LinkedIn gets professional text. X
              gets concise threads. Email gets newsletter layouts. Resonance
              handles every format specification without manual resizing or
              reformatting.
            </p>
          </div>
          <div className="relative h-[400px] w-[592px] shrink-0 overflow-hidden rounded-[12px]">
            <Image
              src="/marketing/platform/resonance/illust-feature-1.png"
              alt="Content formatted for every platform automatically"
              fill
              className="object-contain"
            />
          </div>
        </div>
      </section>

      {/* ── Schedule or publish ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="relative h-[400px] w-[592px] shrink-0 overflow-hidden rounded-[12px]">
            <Image
              src="/marketing/platform/resonance/illust-feature-2.png"
              alt="Schedule or publish content instantly"
              fill
              className="object-contain"
            />
          </div>
          <div className="w-[592px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Schedule or publish instantly
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Queue content for optimal posting times or publish immediately
              across all channels simultaneously. Resonance supports both
              automated scheduling and manual triggers.
            </p>
          </div>
        </div>
      </section>

      {/* ── Approval workflows ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="w-[592px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Approval workflows built in
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Content can route through your team&apos;s approval process before
              publishing. Review, approve, or request changes. All within the
              workflow. Nothing goes live without your say-so.
            </p>
          </div>
          <div className="relative h-[400px] w-[592px] shrink-0 overflow-hidden rounded-[12px]">
            <Image
              src="/marketing/platform/resonance/illust-feature-3.png"
              alt="Built-in approval workflows"
              fill
              className="object-contain"
            />
          </div>
        </div>
      </section>

      {/* ── Stats with animated counters ── */}
      <section className="relative overflow-hidden bg-[#FFEEED]">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.08]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #FF3C51 1px, transparent 1px), linear-gradient(to bottom, #FF3C51 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />
        <div className="relative mx-auto max-w-[1571px] px-[100px] py-[90px]">
          <div className="grid grid-cols-3 gap-[24px]">
            <div className="rounded-[10px] bg-white px-[32px] py-[40px] text-center shadow-[0px_4px_20px_0px_rgba(0,0,0,0.04)]">
              <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-[#FF3C51]">
                <AnimatedCounter target={6} />
              </p>
              <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-[#12122E]">
                Platforms supported natively
              </p>
            </div>
            <div className="rounded-[10px] bg-white px-[32px] py-[40px] text-center shadow-[0px_4px_20px_0px_rgba(0,0,0,0.04)]">
              <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-[#FF3C51]">
                <AnimatedCounter target={1} suffix=" click" />
              </p>
              <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-[#12122E]">
                To publish everywhere
              </p>
            </div>
            <div className="rounded-[10px] bg-white px-[32px] py-[40px] text-center shadow-[0px_4px_20px_0px_rgba(0,0,0,0.04)]">
              <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-[#FF3C51]">
                <AnimatedCounter target={0} />
              </p>
              <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-[#12122E]">
                Manual formatting required
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="relative overflow-hidden bg-[#FFEEED]">
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.08]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #FF3C51 1px, transparent 1px), linear-gradient(to bottom, #FF3C51 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />
        <div className="relative mx-auto max-w-[1571px] px-[100px] py-[80px]">
          <div className="flex flex-col items-center gap-[24px] text-center">
            <span className="inline-block rounded-[20px] bg-[#12122E] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-white">
              Get Started
            </span>

            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[1.4] text-black">
              <span className="box-decoration-clone bg-white px-[29px] py-[8px]" style={{ WebkitBoxDecorationBreak: 'clone' }}>
                See how Resonance<br />distributes your content.
              </span>
            </h2>

            <p className="inline-block bg-white px-[22px] py-[9px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Share your website or a writing sample. We&apos;ll show you what
              A47 produces in your tone.
            </p>

            <Link
              href="/contact"
              className="mt-[24px] inline-block rounded-[8px] bg-[#FF3C51] px-[80px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
            >
              Get a Demo
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
