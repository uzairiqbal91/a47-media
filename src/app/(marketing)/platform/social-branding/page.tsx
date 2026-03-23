import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Social Branding' }

export default function SocialBrandingPage() {
  return (
    <div className="bg-[#FAFAFC]">
      {/* Section 1: Hero */}
      <section className="bg-[#FFEEED]">
        <div className="mx-auto max-w-7xl px-6 py-20 md:py-28 lg:py-32">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:items-center lg:gap-16">
            {/* Left content */}
            <div className="flex-1 text-center lg:text-left">
              <span className="inline-block rounded-full bg-[#FFB3B0] px-6 py-2 font-['Montserrat',sans-serif] text-sm font-medium text-[#12122E]">
                Social &amp; Branding
              </span>
              <h1 className="mt-6 font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold leading-[1.1] text-[#12122E] md:text-[52px] lg:text-[64px]">
                Your brand, everywhere. Without the burnout.
              </h1>
              <p className="mt-6 max-w-xl font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3D3D56] lg:max-w-none">
                Imprint learns your voice. Canvas creates the content. Resonance
                distributes it. Your executives post daily. Your social stays
                active. Nobody burns out.
              </p>
              <Link
                href="/contact"
                className="mt-8 inline-block rounded-lg bg-[#FF3C51] px-8 py-3 font-['Montserrat',sans-serif] text-base font-semibold text-white transition-opacity hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            {/* Right illustration placeholder */}
            <div className="w-full flex-shrink-0 lg:w-[480px]">
              <div className="h-[300px] w-full rounded-lg bg-[#FFD5D3] md:h-[360px] lg:h-[412px]" />
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Three Feature Cards */}
      <section className="mx-auto max-w-7xl px-6 py-20 md:py-28">
        <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-3">
          {[
            {
              title: 'Your CEO posts daily. Without writing a word.',
              description:
                'Imprint learns their voice from interviews, speeches, and existing writing. Canvas generates LinkedIn, X, and Instagram content on a daily cadence.',
            },
            {
              title: 'On-brand comms. Every time.',
              description:
                'Press releases, media statements, investor updates, event recaps. Canvas generates them in your corporate voice, formatted to your templates.',
            },
            {
              title: '100+ posts a month. Zero fatigue.',
              description:
                'Social feeds that generate, format, and schedule themselves. Imprint learns, Canvas generates, Resonance distributes. All automated.',
            },
          ].map((card) => (
            <div
              key={card.title}
              className="rounded-[10px] bg-white p-6 shadow-[0_2px_12px_rgba(0,0,0,0.06)]"
            >
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-[#12122E]">
                {card.title}
              </h3>
              <p className="mt-3 font-['Montserrat',sans-serif] text-sm font-medium leading-relaxed text-[#3D3D56]">
                {card.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* Section 3: Feature Row — text left, illustration right */}
      <section className="mx-auto max-w-7xl px-6 py-20 md:py-28">
        <div className="flex flex-col items-center gap-12 lg:flex-row lg:gap-16">
          <div className="flex-1">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[48px] lg:text-[64px]">
              Imprint learns your brand voice from your own content
            </h2>
            <p className="mt-6 font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3D3D56]">
              Upload sample writing, paste a link, or point it to your social
              profiles. Imprint extracts your tone, vocabulary, style &mdash;
              then writes in it.
            </p>
            <Link
              href="/platform/social-branding/imprint"
              className="mt-6 inline-block font-['Montserrat',sans-serif] text-base font-semibold text-[#FF3C51] transition-opacity hover:opacity-80"
            >
              Learn more about Imprint &rarr;
            </Link>
          </div>
          <div className="w-full flex-shrink-0 lg:w-[480px]">
            <div className="h-[300px] w-full rounded-lg bg-[#FFD5D3] md:h-[360px] lg:h-[412px]" />
          </div>
        </div>
      </section>

      {/* Section 4: Feature Row — illustration left, text right */}
      <section className="mx-auto max-w-7xl px-6 py-20 md:py-28">
        <div className="flex flex-col-reverse items-center gap-12 lg:flex-row lg:gap-16">
          <div className="w-full flex-shrink-0 lg:w-[480px]">
            <div className="h-[300px] w-full rounded-lg bg-[#FFD5D3] md:h-[360px] lg:h-[412px]" />
          </div>
          <div className="flex-1">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[48px] lg:text-[64px]">
              Resonance publishes everywhere, correctly formatted
            </h2>
            <p className="mt-6 font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3D3D56]">
              One piece of content distributed to LinkedIn, Instagram, X, email,
              your CMS. Correctly sized, correctly toned, on schedule. You touch
              nothing.
            </p>
            <Link
              href="/platform/social-branding/resonance"
              className="mt-6 inline-block font-['Montserrat',sans-serif] text-base font-semibold text-[#FF3C51] transition-opacity hover:opacity-80"
            >
              Learn more about Resonance &rarr;
            </Link>
          </div>
        </div>
      </section>

      {/* Section 5: Two Case Study Cards */}
      <section className="mx-auto max-w-7xl px-6 py-20 md:py-28">
        <div className="grid gap-8 md:grid-cols-2">
          <div className="rounded-[10px] bg-[#FFF6E6] p-6">
            <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-[#12122E]">
              A CEO who wanted LinkedIn presence without the time
            </h3>
            <p className="mt-3 font-['Montserrat',sans-serif] text-sm font-medium leading-relaxed text-[#3D3D56]">
              Imprint cloned their voice from keynote transcripts. Five posts
              per week. Engagement tripled. Zero time from the CEO.
            </p>
          </div>
          <div className="rounded-[10px] bg-[#E6F7F0] p-6">
            <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-xl font-bold text-[#12122E]">
              An e-commerce brand needing 100+ product posts monthly
            </h3>
            <p className="mt-3 font-['Montserrat',sans-serif] text-sm font-medium leading-relaxed text-[#3D3D56]">
              Canvas generates product posts from catalogue data. Resonance
              distributes everywhere. Social Manager: now oversees instead of
              creates.
            </p>
          </div>
        </div>
      </section>

      {/* Section 6: CTA */}
      <section className="bg-[#D5BAFF]">
        <div className="mx-auto max-w-7xl px-6 py-20 text-center md:py-28">
          <span className="inline-block rounded-full bg-white/30 px-6 py-2 font-['Montserrat',sans-serif] text-sm font-medium text-[#12122E]">
            Get Started
          </span>
          <h2 className="mt-6 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.1] text-[#12122E] md:text-[48px] lg:text-[64px]">
            See how Imprint learns your voice.
          </h2>
          <p className="mx-auto mt-6 max-w-2xl font-['Montserrat',sans-serif] text-base font-medium leading-relaxed text-[#3D3D56]">
            Share your website or a writing sample. We&apos;ll show you what A47
            produces in your tone.
          </p>
          <Link
            href="/contact"
            className="mt-8 inline-block rounded-lg bg-[#FF3C51] px-8 py-3 font-['Montserrat',sans-serif] text-base font-semibold text-white transition-opacity hover:opacity-90"
          >
            Get a Brand Audit
          </Link>
        </div>
      </section>
    </div>
  )
}
