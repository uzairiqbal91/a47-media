import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Media & Publishing' }

export default function MediaPublishingPage() {
  return (
    <div className="min-h-screen bg-[#FAFAFC]">
      {/* Section 1: Hero */}
      <section className="bg-[#FFEEED]">
        <div className="mx-auto max-w-7xl px-6 py-20 md:py-28 lg:py-32">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:items-center lg:gap-16">
            {/* Left: Text */}
            <div className="flex-1">
              <span className="mb-6 inline-block rounded-full bg-[#FFB3B0] px-5 py-1.5 font-['Montserrat',sans-serif] text-sm font-medium text-[#12122E]">
                Media &amp; Publishing
              </span>
              <h1 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-tight text-[#12122E] md:text-[52px] lg:text-[64px]">
                Your newsroom just got 10x faster.
              </h1>
              <p className="mb-8 max-w-xl font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3A3A4A]">
                Corecast monitors 1,000+ sources. Canvas generates articles at scale. Imprint matches your house style. Resonance distributes across every channel. The engine handles everything else.
              </p>
              <Link
                href="/contact"
                className="inline-block rounded-lg bg-[#FF3C51] px-8 py-3.5 font-['Montserrat',sans-serif] text-base font-semibold text-white transition-opacity hover:opacity-90"
              >
                Get a Publishing Audit
              </Link>
            </div>

            {/* Right: Placeholder illustration */}
            <div className="flex flex-1 items-center justify-center">
              <div className="flex h-[280px] w-full max-w-[480px] items-center justify-center rounded-2xl bg-[#FFB3B0]/40 md:h-[340px]">
                <span className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold text-[#12122E]/30 md:text-[64px]">
                  NEWS 10x
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: The Math Doesn't Work Anymore */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-4xl px-6 py-20 md:py-28 lg:py-32">
          <h2 className="mb-6 text-center font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-tight text-[#12122E] md:text-[52px] lg:text-[64px]">
            The math doesn&apos;t work anymore.
          </h2>
          <p className="mx-auto max-w-3xl text-center font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3A3A4A]">
            Newsrooms create daily editorial across audiences; demand moves faster; more formats, more channels, more markets; video editors, social media managers, newsletter writers; it&apos;s not a team — it&apos;s an entire department. Corecast is an intelligence layer to any publishing operation.
          </p>
        </div>
      </section>

      {/* Section 3: Corecast (text left, illustration right) */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-7xl px-6 py-16 md:py-24">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:gap-16">
            <div className="flex-1">
              <h2 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-tight text-[#12122E] md:text-[52px] lg:text-[64px]">
                Corecast: Source monitoring and verification
              </h2>
              <p className="max-w-xl font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3A3A4A]">
                1,000+ sources monitored in real time. Full analysis, relevance filtering, verification. Your team starts every morning with the stories that matter.
              </p>
            </div>
            <div className="flex flex-1 items-center justify-center">
              <div className="h-[240px] w-full max-w-[480px] rounded-2xl bg-[#E8E8F0] md:h-[300px]" />
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Canvas Articles (illustration left, text right) */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-7xl px-6 py-16 md:py-24">
          <div className="flex flex-col-reverse items-center gap-12 lg:flex-row lg:gap-16">
            <div className="flex flex-1 items-center justify-center">
              <div className="h-[240px] w-full max-w-[480px] rounded-2xl bg-[#E8E8F0] md:h-[300px]" />
            </div>
            <div className="flex-1">
              <h2 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-tight text-[#12122E] md:text-[52px] lg:text-[64px]">
                Canvas: Article generation at scale
              </h2>
              <p className="max-w-xl font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3A3A4A]">
                One source becomes a Reuters-style brief in your house style. Rated 9.2 in A/B testing. Canvas generates from your stories. Articles, video, podcast.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 5: Canvas Video/Podcast (text left, illustration right) */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-7xl px-6 py-16 md:py-24">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:gap-16">
            <div className="flex-1">
              <h2 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-tight text-[#12122E] md:text-[52px] lg:text-[64px]">
                Canvas: Video and podcast from articles
              </h2>
              <p className="max-w-xl font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3A3A4A]">
                One piece of content, published across video, podcast, carousel, social, newsletter, app. Currently runs template-less. Zero to 10+ videos per day.
              </p>
            </div>
            <div className="flex flex-1 items-center justify-center">
              <div className="h-[240px] w-full max-w-[480px] rounded-2xl bg-[#E8E8F0] md:h-[300px]" />
            </div>
          </div>
        </div>
      </section>

      {/* Section 6: Resonance (illustration left, text right) */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-7xl px-6 py-16 md:py-24">
          <div className="flex flex-col-reverse items-center gap-12 lg:flex-row lg:gap-16">
            <div className="flex flex-1 items-center justify-center">
              <div className="h-[240px] w-full max-w-[480px] rounded-2xl bg-[#E8E8F0] md:h-[300px]" />
            </div>
            <div className="flex-1">
              <h2 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-tight text-[#12122E] md:text-[52px] lg:text-[64px]">
                Resonance: Multi-platform distribution
              </h2>
              <p className="max-w-xl font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3A3A4A]">
                One piece of content, published across every platform — website, social, newsletter, app. Correctly formatted for each. One click.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 7: Stats Row */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-7xl px-6 py-16 md:py-24">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className="rounded-[10px] bg-[#FFEEED] px-8 py-6">
              <h3 className="mb-3 font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-[#12122E] md:text-2xl">
                55 articles a day with a team of 3
              </h3>
              <p className="font-['Montserrat',sans-serif] text-sm font-medium leading-relaxed text-[#3A3A4A]">
                35 articles replaced Corecast + Canvas + Resonance. Output up 5x. Headcount down 75%.
              </p>
            </div>
            <div className="rounded-[10px] bg-[#FFEEED] px-8 py-6">
              <h3 className="mb-3 font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-[#12122E] md:text-2xl">
                Daily video without a video team
              </h3>
              <p className="font-['Montserrat',sans-serif] text-sm font-medium leading-relaxed text-[#3A3A4A]">
                Daily to 15+ videos per day.
              </p>
            </div>
            <div className="rounded-[10px] bg-[#FFEEED] px-8 py-6">
              <h3 className="mb-3 font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-[#12122E] md:text-2xl">
                Every platform simultaneously
              </h3>
              <p className="font-['Montserrat',sans-serif] text-sm font-medium leading-relaxed text-[#3A3A4A]">
                Social content published across Instagram, X, LinkedIn, WhatsApp, email and app via Resonance.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 8: CTA */}
      <section className="bg-[#D5BAFF]">
        <div className="mx-auto max-w-4xl px-6 py-20 text-center md:py-28">
          <span className="mb-6 inline-block rounded-full bg-white/30 px-5 py-1.5 font-['Montserrat',sans-serif] text-sm font-medium text-[#12122E]">
            Get Started
          </span>
          <h2 className="mb-4 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-tight text-[#12122E] md:text-[52px] lg:text-[64px]">
            See how Resonance distributes your content.
          </h2>
          <p className="mx-auto mb-8 max-w-2xl font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3A3A4A]">
            Share your website or a writing sample. We&apos;ll show you what A47 produces in your tone.
          </p>
          <Link
            href="/contact"
            className="inline-block rounded-lg bg-[#FF3C51] px-8 py-3.5 font-['Montserrat',sans-serif] text-base font-semibold text-white transition-opacity hover:opacity-90"
          >
            Get a Demo
          </Link>
        </div>
      </section>
    </div>
  )
}
