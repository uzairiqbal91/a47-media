import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Social & Branding' }

export default function SocialBrandingPage() {
  return (
    <div className="bg-[#FAFAFC]">
      {/* ── Hero ── */}
      <section className="bg-[#FFEEED]">
        <div className="mx-auto max-w-[1571px] px-[100px] pt-[81px] pb-[80px]">
          <div className="flex items-start gap-[116px]">
            <div className="w-[721px] shrink-0">
              <span className="inline-block rounded-full bg-[#FFB3B0] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E]">
                Social &amp; Branding
              </span>

              <h1 className="mt-[32px] font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.7664px] text-black">
                Your brand, everywhere. Without the burnout.
              </h1>

              <p className="mt-[32px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
                Imprint learns your voice. Canvas creates the content. Resonance
                distributes it. Your executives post daily. Your social stays
                active. Nobody burns out.
              </p>

              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            {/* Hero illustration */}
            <div className="relative h-[421px] w-[634px] shrink-0 overflow-hidden rounded-[10px]">
              <Image
                src="/marketing/platform/social-branding/hero-image.png"
                alt="Social branding platform — brand voice, social media automation"
                fill
                className="object-cover"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── Three Feature Cards ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="grid grid-cols-3 gap-[24px]">
          {[
            {
              title: 'Your CEO posts daily. Without writing a word.',
              desc: 'Imprint learns their voice from interviews, speeches, and existing writing. Canvas generates LinkedIn, X, and Instagram content on a daily cadence.',
            },
            {
              title: 'On-brand comms. Every time.',
              desc: 'Press releases, media statements, investor updates, event recaps. Canvas generates them in your corporate voice, formatted to your templates.',
            },
            {
              title: '100+ posts a month. Zero fatigue.',
              desc: 'Social feeds that generate, format, and schedule themselves. Imprint learns, Canvas generates, Resonance distributes. All automated.',
            },
          ].map((card) => (
            <div
              key={card.title}
              className="rounded-[10px] bg-white p-[32px] shadow-[0px_25px_30px_0px_rgba(255,60,81,0.1)]"
            >
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-[#12122E]">
                {card.title}
              </h3>
              <p className="mt-[16px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] text-[#3D3D56]">
                {card.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Imprint Feature ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="w-[655.5px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Imprint learns your brand voice from your own content
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Upload sample writing, paste a link, or point it to your social
              profiles. Imprint extracts your tone, vocabulary, style &mdash;
              then writes in it.
            </p>
            <Link
              href="/platform/social-branding/imprint"
              className="mt-[24px] inline-flex items-center gap-[12px] font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E] transition hover:opacity-70"
            >
              Learn more about Imprint
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <path d="M5 12H19M19 12L12 5M19 12L12 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </div>

          {/* Imprint illustration — laptop with social media UI */}
          <div className="relative h-[400px] w-[655.5px] shrink-0 overflow-hidden rounded-[10px] bg-[#FFEEED]">
            <Image
              src="/marketing/platform/social-branding/illust-imprint.png"
              alt="Imprint learns your brand voice"
              fill
              className="object-contain"
            />
          </div>
        </div>
      </section>

      {/* ── Resonance Feature ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          {/* Resonance illustration — social media distribution */}
          <div className="relative h-[400px] w-[655.5px] shrink-0 overflow-hidden rounded-[10px] bg-[#FFEEED]">
            <Image
              src="/marketing/platform/social-branding/illust-resonance.png"
              alt="Resonance publishes everywhere"
              fill
              className="object-contain"
            />
          </div>

          <div className="w-[655.5px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Resonance publishes everywhere, correctly formatted
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              One piece of content distributed to LinkedIn, Instagram, X, email,
              your CMS. Correctly sized, correctly toned, on schedule. You touch
              nothing.
            </p>
            <Link
              href="/platform/social-branding/resonance"
              className="mt-[24px] inline-flex items-center gap-[12px] font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E] transition hover:opacity-70"
            >
              Learn more about Resonance
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <path d="M5 12H19M19 12L12 5M19 12L12 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </div>
        </div>
      </section>

      {/* ── Use Case Cards ── */}
      <section className="relative overflow-hidden bg-[#FFEEED]">
        {/* Grid background */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.08]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #FF3C51 1px, transparent 1px), linear-gradient(to bottom, #FF3C51 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />
        {/* Top gradient fade from page bg */}
        <div className="absolute left-0 right-0 top-0 h-[168px] bg-gradient-to-b from-[#FAFAFC] to-transparent" />
        {/* Bottom gradient fade to CTA */}
        <div className="absolute left-0 right-0 bottom-0 h-[168px] bg-gradient-to-b from-transparent to-[#FFEEED]" />

        <div className="relative mx-auto max-w-[1571px] px-[100px] py-[120px]">
          <div className="grid grid-cols-2 gap-[38px]">
            <div className="rounded-[10px] bg-white p-[32px] shadow-[0px_4px_20px_0px_rgba(0,0,0,0.04)]">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] text-[#0D1137]">
                A CEO who wanted LinkedIn presence without the time
              </h3>
              <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-normal leading-[28px] text-[#4A5565]">
                Imprint cloned their voice from keynote transcripts. Five posts
                per week. Engagement tripled. Zero time from the CEO.
              </p>
            </div>
            <div className="rounded-[10px] bg-white p-[32px] shadow-[0px_4px_20px_0px_rgba(0,0,0,0.04)]">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] text-[#0D1137]">
                An e-commerce brand needing 100+ product posts monthly
              </h3>
              <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-normal leading-[28px] text-[#4A5565]">
                Canvas generates product posts from catalogue data. Resonance
                distributes everywhere. Social manager now oversees instead of
                creates.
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

            <h2 className="inline-block bg-white px-[29px] py-[8px] font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              See how Imprint learns your voice.
            </h2>

            <p className="inline-block bg-white px-[22px] py-[9px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Share your website or a writing sample. We&apos;ll show you what
              A47 produces in your tone.
            </p>

            <Link
              href="/contact"
              className="mt-[24px] inline-block rounded-[8px] bg-[#FF3C51] px-[80px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
            >
              Get a Brand Audit
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
