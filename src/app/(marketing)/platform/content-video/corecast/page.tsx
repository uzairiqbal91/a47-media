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

export default function CorecastPage() {
  return (
    <div className="bg-[#FAFAFC]">
      {/* ── Hero ── */}
      <section className="bg-[#F4EDFF]">
        <div className="mx-auto max-w-[1571px] px-[100px] pt-[81px] pb-[80px]">
          <div className="flex items-start gap-[116px]">
            <div className="w-[721px] shrink-0">
              <span className="inline-block rounded-full bg-[#D5BAFF] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E]">
                Corecast
              </span>

              <h1 className="mt-[32px] font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.7664px] text-black">
                Know everything.
                <br />
                Monitor nothing.
              </h1>

              <p className="mt-[32px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
                Corecast monitors 1,000+ sources and processes 50,000+ articles
                daily. Filtering, ranking, and verifying so your team starts
                every morning with the stories that matter.
              </p>

              <a
                href="https://a47news.ai/"
                target="_blank"
                rel="noopener noreferrer"
                className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                See it Live
              </a>
            </div>

            <div className="relative h-[412px] w-[621px] shrink-0 overflow-hidden rounded-[10px]">
              <Image
                src="/marketing/platform/corecast/hero-picture.png"
                alt="Corecast monitoring dashboard"
                fill
                className="object-cover"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── 3-Step Process ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="grid grid-cols-3 gap-[24px]">
          {[
            {
              step: '1',
              title: 'Sources connected',
              desc: 'News sites, RSS feeds, social platforms, competitor pages, regulatory databases, custom sources. Corecast ingests them all.',
            },
            {
              step: '2',
              title: 'Filtered and ranked',
              desc: "Update a story processed daily. Corecast surfaces what's relevant to your industry, your brand, and your priorities. Everything else is filtered out.",
            },
            {
              step: '3',
              title: 'Verified and delivered',
              desc: 'Content is deduplicated, relevance-scored, and delivered to your team or directly to Canvas for content generation. Every morning starts with intelligence.',
            },
          ].map((card) => (
            <div
              key={card.step}
              className="rounded-[10px] border-t-[3px] border-[#7C3AED] bg-white p-[32px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]"
            >
              <span className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold leading-none text-[#7C3AED]">
                {card.step}
              </span>
              <h3 className="mt-[24px] font-['Saira_Semi_Condensed',sans-serif] text-[20px] font-bold text-[#12122E]">
                {card.title}
              </h3>
              <p className="mt-[12px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] text-[#4E5068]">
                {card.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ── 1,000+ sources ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="w-[655.5px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              1,000+ sources monitored in real time
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Not just headlines. Corecast analyzes full articles, extracts key
              information, and ranks by relevance to your specific industry and
              brand priorities.
            </p>
          </div>
          <div className="relative h-[400px] w-[655.5px] shrink-0 overflow-hidden rounded-[10px] bg-[#F4EDFF]">
            <Image
              src="/marketing/platform/corecast/illust-feature-1.png"
              alt="1,000+ sources monitored in real time"
              fill
              className="object-contain"
            />
          </div>
        </div>
      </section>

      {/* ── Custom source configuration ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="relative h-[400px] w-[655.5px] shrink-0 overflow-hidden rounded-[10px] bg-[#F4EDFF]">
            <Image
              src="/marketing/platform/corecast/illust-feature-2.png"
              alt="Custom source configuration"
              fill
              className="object-contain"
            />
          </div>
          <div className="w-[655.5px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Custom source configuration
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Add your own sources. Competitor sites, niche publications,
              regulatory feeds, internal databases. Corecast monitors what
              matters to you, not a generic news feed.
            </p>
          </div>
        </div>
      </section>

      {/* ── Direct pipeline to Canvas ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="w-[655.5px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Direct pipeline to Canvas
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Corecast doesn&apos;t just surface content. It feeds it directly
              into Canvas for generation. One source becomes seven formats
              without manual handoff.
            </p>
          </div>
          <div className="relative h-[400px] w-[655.5px] shrink-0 overflow-hidden rounded-[10px] bg-[#F4EDFF]">
            <Image
              src="/marketing/platform/corecast/illust-feature-3.png"
              alt="Direct pipeline to Canvas"
              fill
              className="object-contain"
            />
          </div>
        </div>
      </section>

      {/* ── Stats with animated counters ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="grid grid-cols-3 gap-[24px]">
          <div className="rounded-[10px] bg-[#F4EDFF] px-[32px] py-[40px] text-center">
            <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-[#7C3AED]">
              <AnimatedCounter target={1000} suffix="+" />
            </p>
            <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-[#12122E]">
              Sources monitored
            </p>
          </div>
          <div className="rounded-[10px] bg-[#F4EDFF] px-[32px] py-[40px] text-center">
            <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-[#7C3AED]">
              <AnimatedCounter target={50000} suffix="+" />
            </p>
            <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-[#12122E]">
              Articles processed daily
            </p>
          </div>
          <div className="rounded-[10px] bg-[#F4EDFF] px-[32px] py-[40px] text-center">
            <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-[#7C3AED]">
              <AnimatedCounter prefix="<" target={1} suffix=" min" />
            </p>
            <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-[#12122E]">
              Source to Intelligence
            </p>
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="relative overflow-hidden bg-[#D5BAFF]">
        <div
          className="pointer-events-none absolute inset-0 opacity-10"
          style={{
            backgroundImage:
              'linear-gradient(to right, #12122E 1px, transparent 1px), linear-gradient(to bottom, #12122E 1px, transparent 1px)',
            backgroundSize: '60px 60px',
          }}
        />
        <div className="relative mx-auto max-w-[1571px] px-[100px] py-[80px]">
          <div className="flex flex-col items-center gap-[24px] text-center">
            <span className="inline-block rounded-[20px] bg-[#12122E] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-white">
              Get Started
            </span>

            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[1.4] text-black">
              <span className="box-decoration-clone bg-white px-[29px] py-[8px]" style={{ WebkitBoxDecorationBreak: 'clone' }}>
                See what Corecast would surface<br />for your industry.
              </span>
            </h2>

            <p className="inline-block bg-white px-[22px] py-[9px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Tell us your sector. We&apos;ll show you tomorrow&apos;s
              intelligence brief.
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
