import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Resonance' }

export default function ResonancePage() {
  return (
    <div className="min-h-screen bg-[#FAFAFC]">
      {/* Section 1: Hero */}
      <section className="bg-[#FFEEED]">
        <div className="mx-auto max-w-7xl px-6 py-20 md:py-32">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:items-start lg:gap-16">
            {/* Left content */}
            <div className="flex flex-1 flex-col items-center text-center lg:items-start lg:text-left">
              <span className="mb-6 inline-block rounded-full bg-[#FFB3B0] px-6 py-2 font-['Montserrat',sans-serif] text-[14px] font-medium text-[#12122E]">
                Resonance
              </span>
              <h1 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[64px]">
                Publish everywhere.
                <br />
                Touch nothing.
              </h1>
              <p className="mb-8 max-w-xl font-['Montserrat',sans-serif] text-[16px] font-medium leading-relaxed text-[#4A4A68]">
                Resonance takes content from Canvas and distributes it across
                every channel. Correctly formatted, correctly sized, on
                schedule. One click. Every platform.
              </p>
              <Link
                href="/contact"
                className="inline-flex items-center rounded-lg bg-[#FF3C51] px-8 py-3 font-['Montserrat',sans-serif] text-[16px] font-semibold text-white transition-opacity hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            {/* Right illustration placeholder */}
            <div className="w-full flex-1">
              <div className="h-[300px] w-full rounded-lg bg-[#FFD6D4] md:h-[412px]" />
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Platform Icons Row */}
      <section className="mx-auto max-w-7xl px-6 py-20 md:py-28">
        <h2 className="mb-16 text-center font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[64px]">
          Every channel. One click.
        </h2>
        <div className="grid grid-cols-3 gap-8 md:grid-cols-6">
          {[
            'LinkedIn',
            'X/Twitter',
            'Instagram',
            'Facebook',
            'YouTube',
            'TikTok',
          ].map((platform) => (
            <div key={platform} className="flex flex-col items-center gap-3">
              <div className="h-[56px] w-[56px] rounded-full bg-[#FFEEED]" />
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#12122E]">
                {platform}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Section 3: Feature Row — text left, illustration right */}
      <section className="mx-auto max-w-7xl px-6 py-16 md:py-24">
        <div className="flex flex-col items-center gap-12 lg:flex-row lg:gap-16">
          <div className="flex-1">
            <h2 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[64px]">
              Formatted for every platform automatically
            </h2>
            <p className="max-w-xl font-['Montserrat',sans-serif] text-[16px] font-medium leading-relaxed text-[#4A4A68]">
              Instagram gets square images. LinkedIn gets professional text. X
              gets concise threads. Email gets newsletter layouts. Resonance
              handles every format specification without manual resizing or
              reformatting.
            </p>
          </div>
          <div className="w-full flex-1">
            <div className="h-[300px] w-full rounded-lg bg-[#FFEEED] md:h-[400px]" />
          </div>
        </div>
      </section>

      {/* Section 4: Feature Row — illustration left, text right */}
      <section className="mx-auto max-w-7xl px-6 py-16 md:py-24">
        <div className="flex flex-col-reverse items-center gap-12 lg:flex-row lg:gap-16">
          <div className="w-full flex-1">
            <div className="h-[300px] w-full rounded-lg bg-[#FFEEED] md:h-[400px]" />
          </div>
          <div className="flex-1">
            <h2 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[64px]">
              Schedule or publish instantly
            </h2>
            <p className="max-w-xl font-['Montserrat',sans-serif] text-[16px] font-medium leading-relaxed text-[#4A4A68]">
              Queue content for optimal posting times or publish immediately
              across all channels simultaneously. Resonance supports both
              automated scheduling and manual triggers.
            </p>
          </div>
        </div>
      </section>

      {/* Section 5: Feature Row — text left, illustration right */}
      <section className="mx-auto max-w-7xl px-6 py-16 md:py-24">
        <div className="flex flex-col items-center gap-12 lg:flex-row lg:gap-16">
          <div className="flex-1">
            <h2 className="mb-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[64px]">
              Approval workflows built in
            </h2>
            <p className="max-w-xl font-['Montserrat',sans-serif] text-[16px] font-medium leading-relaxed text-[#4A4A68]">
              Content can route through your team&apos;s approval process before
              publishing. Review, approve, or request changes. All within the
              workflow. Nothing goes live without your say-so.
            </p>
          </div>
          <div className="w-full flex-1">
            <div className="h-[300px] w-full rounded-lg bg-[#FFEEED] md:h-[400px]" />
          </div>
        </div>
      </section>

      {/* Section 6: Stats Row */}
      <section className="mx-auto max-w-7xl px-6 py-16 md:py-24">
        <div className="grid gap-6 md:grid-cols-3">
          {[
            { value: '6', label: 'Platforms supported natively' },
            { value: '1 click', label: 'To publish everywhere' },
            { value: '0', label: 'Manual formatting required' },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-[10px] bg-[#FF3C51] px-8 py-6 text-center text-white"
            >
              <p className="mb-1 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold md:text-[40px]">
                {stat.value}
              </p>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium">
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
            See how Resonance distributes your content.
          </h2>
          <p className="mb-8 font-['Montserrat',sans-serif] text-[16px] font-medium text-[#12122E]/80">
            Share your website or a writing sample. We&apos;ll show you what A47
            produces in your tone.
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
