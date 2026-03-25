import Image from 'next/image'
import type { Metadata } from 'next'
import { AnimatedCounter } from '@/components/marketing/AnimatedCounter'
import { FeatureRow } from '@/components/marketing/FeatureRow'
import { MarketingCTA } from '@/components/marketing/MarketingCTA'

export const metadata: Metadata = { title: 'Corecast' }

export default function CorecastPage() {
  return (
    <div className="bg-marketing-bg">
      {/* ── Hero ── */}
      <section className="bg-[#F4EDFF]">
        <div className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 pt-[81px] pb-[80px]">
          <div className="flex flex-col items-start gap-[40px] lg:flex-row lg:gap-16 xl:gap-24">
            <div className="w-full lg:flex-1 lg:shrink-0">
              <span className="inline-block rounded-full bg-[#D5BAFF] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-marketing-navy">
                Corecast
              </span>

              <h1 className="mt-[32px] font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px] text-black">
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
                className="mt-[32px] inline-block rounded-[8px] bg-marketing-red w-full sm:w-auto px-8 md:px-12 lg:px-16 py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                See it Live
              </a>
            </div>

            <div className="relative h-[300px] w-full overflow-hidden rounded-[10px] md:h-[412px] lg:w-[621px] lg:shrink-0">
              <Image
                src="/marketing/platform/corecast/hero-picture.png"
                alt="Corecast monitoring dashboard"
                fill
                sizes="(max-width: 1024px) 100vw, 621px"
                className="object-cover"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── 3-Step Process ── */}
      <section className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-[90px]">
        <div className="grid grid-cols-1 gap-[24px] md:grid-cols-3">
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
              <h3 className="mt-[24px] font-['Saira_Semi_Condensed',sans-serif] text-[20px] font-bold text-marketing-navy">
                {card.title}
              </h3>
              <p className="mt-[12px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] text-marketing-text-secondary">
                {card.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Feature Rows ── */}
      <FeatureRow
        title="1,000+ sources monitored in real time"
        description="Not just headlines. Corecast analyzes full articles, extracts key information, and ranks by relevance to your specific industry and brand priorities."
        imageSrc="/marketing/platform/corecast/illust-feature-1.png"
        imageAlt="1,000+ sources monitored in real time"
        imagePosition="right"
        bgColor="#F4EDFF"
      />

      <FeatureRow
        title="Custom source configuration"
        description="Add your own sources. Competitor sites, niche publications, regulatory feeds, internal databases. Corecast monitors what matters to you, not a generic news feed."
        imageSrc="/marketing/platform/corecast/illust-feature-2.png"
        imageAlt="Custom source configuration"
        imagePosition="left"
        bgColor="#F4EDFF"
      />

      <FeatureRow
        title="Direct pipeline to Canvas"
        description="Corecast doesn't just surface content. It feeds it directly into Canvas for generation. One source becomes seven formats without manual handoff."
        imageSrc="/marketing/platform/corecast/illust-feature-3.png"
        imageAlt="Direct pipeline to Canvas"
        imagePosition="right"
        bgColor="#F4EDFF"
      />

      {/* ── Stats with animated counters ── */}
      <section className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-[90px]">
        <div className="grid grid-cols-1 gap-[24px] md:grid-cols-3">
          <div className="rounded-[10px] bg-[#F4EDFF] px-[32px] py-[40px] text-center">
            <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-[#7C3AED]">
              <AnimatedCounter target={1000} suffix="+" />
            </p>
            <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-navy">
              Sources monitored
            </p>
          </div>
          <div className="rounded-[10px] bg-[#F4EDFF] px-[32px] py-[40px] text-center">
            <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-[#7C3AED]">
              <AnimatedCounter target={50000} suffix="+" />
            </p>
            <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-navy">
              Articles processed daily
            </p>
          </div>
          <div className="rounded-[10px] bg-[#F4EDFF] px-[32px] py-[40px] text-center">
            <p className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-[#7C3AED]">
              <AnimatedCounter prefix="<" target={1} suffix=" min" />
            </p>
            <p className="mt-[8px] font-['Montserrat',sans-serif] text-[16px] font-medium text-marketing-navy">
              Source to Intelligence
            </p>
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <MarketingCTA
        heading={<>See what Corecast would surface<br />for your industry.</>}
        description="Tell us your sector. We'll show you tomorrow's intelligence brief."
        bgColor="#D5BAFF"
      />
    </div>
  )
}
