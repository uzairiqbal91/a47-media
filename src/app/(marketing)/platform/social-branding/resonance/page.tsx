import Image from 'next/image'
import type { Metadata } from 'next'
import { AnimatedCounter } from '@/components/marketing/AnimatedCounter'
import { FeatureRow } from '@/components/marketing/FeatureRow'
import { MarketingCTA } from '@/components/marketing/MarketingCTA'

export const metadata: Metadata = { title: 'Resonance' }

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
    <div className="bg-marketing-bg">
      {/* ── Hero ── */}
      <section className="bg-[#FFEEED]">
        <div className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 pt-[81px] pb-[80px]">
          <div className="flex flex-col items-start gap-[40px] lg:flex-row lg:gap-16 xl:gap-24">
            <div className="w-full lg:flex-1 lg:shrink-0">
              <span className="inline-block rounded-full bg-[#FFB3B0] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-marketing-navy">
                Resonance
              </span>

              <h1 className="mt-[32px] font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px] text-black">
                Publish everywhere.
                <br />
                Touch nothing.
              </h1>

              <p className="mt-[32px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
                Resonance takes content from Canvas and distributes it across
                every channel. Correctly formatted, correctly sized, on
                schedule. One click. Every platform.
              </p>

              <a
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-marketing-red w-full sm:w-auto px-8 md:px-12 lg:px-16 py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                Get a Demo
              </a>
            </div>

            <div className="relative h-[300px] w-full overflow-hidden rounded-[10px] md:h-[412px] lg:w-[621px] lg:shrink-0">
              <Image
                src="/marketing/platform/resonance/hero-image.png"
                alt="Resonance social distribution dashboard"
                fill
                sizes="(max-width: 1024px) 100vw, 621px"
                className="object-cover"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── Platform Icons ── */}
      <section className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-[90px]">
        <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight text-black">
          Every channel. One click.
        </h2>

        <div className="mt-[48px] flex flex-wrap items-start justify-center gap-[24px] md:gap-[48px]">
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
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-marketing-navy">
                {p.name}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* ── Feature Rows ── */}
      <FeatureRow
        title="Formatted for every platform automatically"
        description="Instagram gets square images. LinkedIn gets professional text. X gets concise threads. Email gets newsletter layouts. Resonance handles every format specification without manual resizing or reformatting."
        imageSrc="/marketing/platform/resonance/illust-feature-1.png"
        imageAlt="Content formatted for every platform automatically"
        imagePosition="right"
        bgColor="#FFEEED"
      />

      <FeatureRow
        title="Schedule or publish instantly"
        description="Queue content for optimal posting times or publish immediately across all channels simultaneously. Resonance supports both automated scheduling and manual triggers."
        imageSrc="/marketing/platform/resonance/illust-feature-2.png"
        imageAlt="Schedule or publish content instantly"
        imagePosition="left"
        bgColor="#FFEEED"
      />

      <FeatureRow
        title="Approval workflows built in"
        description="Content can route through your team's approval process before publishing. Review, approve, or request changes. All within the workflow. Nothing goes live without your say-so."
        imageSrc="/marketing/platform/resonance/illust-feature-3.png"
        imageAlt="Built-in approval workflows"
        imagePosition="right"
        bgColor="#FFEEED"
      />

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
        <div className="relative mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-[90px]">
          <div className="grid grid-cols-1 gap-[24px] md:grid-cols-3">
            <div className="rounded-[10px] bg-white px-[32px] py-[40px] text-center shadow-[0px_4px_20px_0px_rgba(0,0,0,0.04)]">
              <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-marketing-red">
                <AnimatedCounter target={6} />
              </p>
              <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-navy">
                Platforms supported natively
              </p>
            </div>
            <div className="rounded-[10px] bg-white px-[32px] py-[40px] text-center shadow-[0px_4px_20px_0px_rgba(0,0,0,0.04)]">
              <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-marketing-red">
                <AnimatedCounter target={1} suffix=" click" />
              </p>
              <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-navy">
                To publish everywhere
              </p>
            </div>
            <div className="rounded-[10px] bg-white px-[32px] py-[40px] text-center shadow-[0px_4px_20px_0px_rgba(0,0,0,0.04)]">
              <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-marketing-red">
                <AnimatedCounter target={0} />
              </p>
              <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-navy">
                Manual formatting required
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <MarketingCTA
        heading={<>See how Resonance<br />distributes your content.</>}
        description="Share your website or a writing sample. We'll show you what A47 produces in your tone."
        bgColor="#FFEEED"
        gridColor="#FF3C51"
        gridSize="24px"
      />
    </div>
  )
}
