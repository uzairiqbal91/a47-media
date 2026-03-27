import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { FeatureRow } from '@/components/marketing/FeatureRow'
import { MarketingCTA } from '@/components/marketing/MarketingCTA'

export const metadata: Metadata = { title: 'Social & Branding' }

export default function SocialBrandingPage() {
  return (
    <div className="bg-marketing-bg">
      {/* ── Hero ── */}
      <section className="bg-[#FFEEED]">
        <div className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 pt-20 pb-20">
          <div className="flex flex-col lg:flex-row items-start gap-10 lg:gap-16 xl:gap-24">
            <div className="w-full lg:flex-1 lg:shrink-0">
              <span className="inline-block rounded-full bg-[#FFB3B0] px-6 py-2 font-sans text-[14px] font-bold text-marketing-navy">
                Social &amp; Branding
              </span>

              <h1 className="mt-8 font-display text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px] text-foreground">
                Your brand, everywhere. Without the burnout.
              </h1>

              <p className="mt-8 font-sans text-[16px] font-medium leading-[28px] text-foreground">
                Imprint learns your voice. Canvas creates the content. Resonance
                distributes it. Your executives post daily. Your social stays
                active. Nobody burns out.
              </p>

              <Link
                href="/contact"
                className="mt-8 inline-block rounded-[8px] bg-marketing-red w-full sm:w-auto px-8 md:px-12 lg:px-16 py-3 font-sans text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            {/* Hero illustration */}
            <div className="relative h-[300px] w-full lg:h-[421px] lg:w-[634px] lg:shrink-0 overflow-hidden rounded-[10px]">
              <Image
                src="/marketing/platform/social-branding/hero-image.png"
                alt="Social branding platform — brand voice, social media automation"
                fill
                sizes="(max-width: 1024px) 100vw, 634px"
                className="object-cover"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── Three Feature Cards ── */}
      <section className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-24">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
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
              className="rounded-[10px] bg-card p-8 shadow-[0px_25px_30px_0px_rgba(255,60,81,0.1)]"
            >
              <h3 className="font-display text-[24px] font-bold text-marketing-navy">
                {card.title}
              </h3>
              <p className="mt-4 font-sans text-[14px] font-medium leading-[20px] text-[#3D3D56]">
                {card.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Imprint Feature ── */}
      <FeatureRow
        title="Imprint learns your brand voice from your own content"
        description="Upload sample writing, paste a link, or point it to your social profiles. Imprint extracts your tone, vocabulary, style — then writes in it."
        imageSrc="/marketing/platform/social-branding/illust-imprint.png"
        imageAlt="Imprint learns your brand voice"
        bgColor="#FFEEED"
        link={{ text: "Learn more about Imprint", href: "/platform/social-branding/imprint" }}
      />

      {/* ── Resonance Feature ── */}
      <FeatureRow
        title="Resonance publishes everywhere, correctly formatted"
        description="One piece of content distributed to LinkedIn, Instagram, X, email, your CMS. Correctly sized, correctly toned, on schedule. You touch nothing."
        imageSrc="/marketing/platform/social-branding/illust-resonance.png"
        imageAlt="Resonance publishes everywhere"
        imagePosition="left"
        bgColor="#FFEEED"
        link={{ text: "Learn more about Resonance", href: "/platform/social-branding/resonance" }}
      />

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
        <div className="absolute left-0 right-0 top-0 h-[168px] bg-gradient-to-b from-marketing-bg to-transparent" />
        {/* Bottom gradient fade to CTA */}
        <div className="absolute left-0 right-0 bottom-0 h-[168px] bg-gradient-to-b from-transparent to-[#FFEEED]" />

        <div className="relative mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-32">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-10">
            <div className="rounded-[10px] bg-card p-8 shadow-[0px_4px_20px_0px_rgba(0,0,0,0.04)]">
              <h3 className="font-display text-[36px] font-bold leading-[40px] text-[#0D1137]">
                A CEO who wanted LinkedIn presence without the time
              </h3>
              <p className="mt-6 font-sans text-[16px] font-normal leading-[28px] text-[#4A5565]">
                Imprint cloned their voice from keynote transcripts. Five posts
                per week. Engagement tripled. Zero time from the CEO.
              </p>
            </div>
            <div className="rounded-[10px] bg-card p-8 shadow-[0px_4px_20px_0px_rgba(0,0,0,0.04)]">
              <h3 className="font-display text-[36px] font-bold leading-[40px] text-[#0D1137]">
                An e-commerce brand needing 100+ product posts monthly
              </h3>
              <p className="mt-6 font-sans text-[16px] font-normal leading-[28px] text-[#4A5565]">
                Canvas generates product posts from catalogue data. Resonance
                distributes everywhere. Social manager now oversees instead of
                creates.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <MarketingCTA
        heading="See how Imprint learns your voice."
        description="Share your website or a writing sample. We'll show you what A47 produces in your tone."
        buttonText="Get a Brand Audit"
        bgColor="#FFEEED"
        gridColor="#FF3C51"
        gridSize="24px"
      />
    </div>
  )
}
