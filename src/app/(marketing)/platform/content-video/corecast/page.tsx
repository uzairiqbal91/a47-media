import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Corecast' }

export default function CorecastPage() {
  return (
    <div className="min-h-screen bg-[#FAFAFC]">
      {/* Section 1: Hero */}
      <section className="bg-[#F4EDFF]">
        <div className="mx-auto max-w-7xl px-6 py-20 md:py-32">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:items-start lg:gap-16">
            {/* Left content */}
            <div className="flex flex-1 flex-col items-center text-center lg:items-start lg:text-left">
              <span className="mb-6 inline-block rounded-full bg-[#D5BAFF] px-6 py-2 font-['Montserrat',sans-serif] text-[14px] font-medium text-[#12122E]">
                Corecast
              </span>
              <h1 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[64px]">
                Know everything.
                <br />
                Monitor nothing.
              </h1>
              <p className="mb-8 max-w-xl font-['Montserrat',sans-serif] text-[16px] font-medium leading-relaxed text-[#4A4A68]">
                Corecast monitors 1,000+ sources and processes 50,000+ articles
                daily. Filtering, ranking, and verifying so your team starts
                every morning with the stories that matter.
              </p>
              <Link
                href="https://a47news.ai/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-lg bg-[#FF3C51] px-8 py-3 font-['Montserrat',sans-serif] text-[16px] font-semibold text-white transition-opacity hover:opacity-90"
              >
                See it Live
              </Link>
            </div>

            {/* Right illustration placeholder */}
            <div className="w-full flex-1">
              <div className="h-[300px] w-full rounded-lg bg-[#E8D5FF] md:h-[412px]" />
            </div>
          </div>

          {/* Search bar mockup */}
          <div className="mx-auto mt-12 max-w-2xl">
            <div className="flex items-center rounded-full border border-[#D5BAFF] bg-white px-6 py-3 shadow-sm">
              <svg
                className="mr-3 h-5 w-5 text-[#9CA3AF]"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                />
              </svg>
              <span className="font-['Montserrat',sans-serif] text-[14px] text-[#9CA3AF]">
                mtpublish.com
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: 3-Step Process */}
      <section className="mx-auto max-w-7xl px-6 py-20 md:py-28">
        <div className="grid gap-8 md:grid-cols-3">
          {[
            {
              step: '1',
              title: 'Sources connected',
              description:
                'News sites, RSS feeds, social platforms, competitor pages, regulatory databases, custom sources. Corecast ingests them all.',
            },
            {
              step: '2',
              title: 'Filtered and ranked',
              description:
                "Update a story processed daily. Corecast surfaces what's relevant to your industry, your brand, and your priorities. Everything else is filtered out.",
            },
            {
              step: '3',
              title: 'Verified and delivered',
              description:
                'Content is deduplicated, relevance-scored, and delivered to your team or directly to Canvas for content generation. Every morning starts with intelligence.',
            },
          ].map((card) => (
            <div
              key={card.step}
              className="rounded-lg border border-[#E5E7EB] bg-white p-8"
              style={{ borderTop: '4px solid #7C3AED' }}
            >
              <span className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#F4EDFF] font-['Saira_Semi_Condensed',sans-serif] text-[18px] font-bold text-[#7C3AED]">
                {card.step}
              </span>
              <h3 className="mb-3 font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-[#12122E]">
                {card.title}
              </h3>
              <p className="font-['Montserrat',sans-serif] text-[14px] font-medium leading-relaxed text-[#4A4A68]">
                {card.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Section 3: Feature Row — text left, illustration right */}
      <section className="mx-auto max-w-7xl px-6 py-16 md:py-24">
        <div className="flex flex-col items-center gap-12 lg:flex-row lg:gap-16">
          <div className="flex-1">
            <h2 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[64px]">
              1,000+ sources monitored in real time
            </h2>
            <p className="max-w-xl font-['Montserrat',sans-serif] text-[16px] font-medium leading-relaxed text-[#4A4A68]">
              Not just headlines. Corecast analyzes full articles, extracts key
              information, and ranks by relevance to your specific industry and
              brand priorities.
            </p>
          </div>
          <div className="w-full flex-1">
            <div className="h-[300px] w-full rounded-lg bg-[#F4EDFF] md:h-[400px]" />
          </div>
        </div>
      </section>

      {/* Section 4: Feature Row — illustration left, text right */}
      <section className="mx-auto max-w-7xl px-6 py-16 md:py-24">
        <div className="flex flex-col-reverse items-center gap-12 lg:flex-row lg:gap-16">
          <div className="w-full flex-1">
            <div className="h-[300px] w-full rounded-lg bg-[#F4EDFF] md:h-[400px]" />
          </div>
          <div className="flex-1">
            <h2 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[64px]">
              Custom source configuration
            </h2>
            <p className="max-w-xl font-['Montserrat',sans-serif] text-[16px] font-medium leading-relaxed text-[#4A4A68]">
              Add your own sources. Competitor sites, niche publications,
              regulatory feeds, internal databases. Corecast monitors what
              matters to you, not a generic news feed.
            </p>
          </div>
        </div>
      </section>

      {/* Section 5: Feature Row — text left, illustration right */}
      <section className="mx-auto max-w-7xl px-6 py-16 md:py-24">
        <div className="flex flex-col items-center gap-12 lg:flex-row lg:gap-16">
          <div className="flex-1">
            <h2 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[64px]">
              Direct pipeline to Canvas
            </h2>
            <p className="max-w-xl font-['Montserrat',sans-serif] text-[16px] font-medium leading-relaxed text-[#4A4A68]">
              Corecast doesn&apos;t just surface content. It feeds it directly
              into Canvas for generation. One source becomes seven formats
              without manual handoff.
            </p>
          </div>
          <div className="w-full flex-1">
            <div className="h-[300px] w-full rounded-lg bg-[#F4EDFF] md:h-[400px]" />
          </div>
        </div>
      </section>

      {/* Section 6: Stats Row */}
      <section className="mx-auto max-w-7xl px-6 py-16 md:py-24">
        <div className="grid gap-6 md:grid-cols-3">
          {[
            { value: '1,000+', label: 'Sources monitored' },
            { value: '50,000+', label: 'Articles processed daily' },
            { value: '<1 min', label: 'Source to intelligence' },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-[10px] bg-[#F4EDFF] px-8 py-6 text-center"
            >
              <p className="mb-1 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold text-[#12122E] md:text-[40px]">
                {stat.value}
              </p>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium text-[#4A4A68]">
                {stat.label}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Section 7: CTA */}
      <section className="bg-[#D5BAFF]">
        <div className="mx-auto max-w-3xl px-6 py-20 text-center md:py-28">
          <span className="mb-6 inline-block rounded-full bg-[#12122E] px-6 py-2 font-['Montserrat',sans-serif] text-[14px] font-medium text-white">
            Get Started
          </span>
          <h2 className="mb-4 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[48px]">
            See what Corecast would surface{' '}
            <span className="rounded bg-white/60 px-2">for your industry.</span>
          </h2>
          <p className="mb-8 font-['Montserrat',sans-serif] text-[16px] font-medium text-[#12122E]/80">
            Tell us your sector. We&apos;ll show you tomorrow&apos;s
            intelligence brief.
          </p>
          <Link
            href="/contact"
            className="inline-flex items-center rounded-lg bg-[#FF3C51] px-8 py-3 font-['Montserrat',sans-serif] text-[16px] font-semibold text-white transition-opacity hover:opacity-90"
          >
            Get a Demo
          </Link>
        </div>
      </section>
    </div>
  )
}
