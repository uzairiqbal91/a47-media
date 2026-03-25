import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'
import { FeatureRow } from '@/components/marketing/FeatureRow'
import { MarketingCTA } from '@/components/marketing/MarketingCTA'

export const metadata: Metadata = { title: 'Imprint' }

export default function ImprintPage() {
  return (
    <div className="bg-marketing-bg">
      {/* ── Hero ── */}
      <section className="bg-[#FFEEED]">
        <div className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 pt-[81px] pb-[80px]">
          <div className="flex flex-col lg:flex-row items-start gap-[40px] lg:gap-16 xl:gap-24">
            <div className="w-full lg:flex-1 lg:shrink-0">
              <span className="inline-block rounded-full bg-[#FFB3B0] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-marketing-navy">
                Imprint
              </span>

              <h1 className="mt-[32px] font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px] text-black">
                Your voice. Learned. Applied. Everywhere.
              </h1>

              <p className="mt-[32px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
                Imprint analyzes your existing content and extracts your brand
                voice, tone, vocabulary, style, personality. Then it applies that
                voice to everything A47 generates.
              </p>

              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-marketing-red w-full sm:w-auto px-8 md:px-12 lg:px-16 py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            <div className="relative h-[300px] w-full lg:h-[412px] lg:w-[621px] lg:shrink-0 overflow-hidden rounded-[10px]">
              <Image
                src="/marketing/platform/imprint/hero-image.png"
                alt="Imprint brand voice analysis showing typography, colors, and voice profiles"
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
        <div className="grid grid-cols-1 md:grid-cols-3 gap-[24px]">
          {[
            {
              step: '1',
              title: 'Feed it your content',
              desc: 'Upload writing samples, paste a URL, point it at your social profiles, or share interview transcripts. Imprint ingests it all.',
            },
            {
              step: '2',
              title: 'It extracts your voice',
              desc: 'Tone, vocabulary, sentence structure, personality, formality level. Imprint builds a complete voice profile unique to your brand.',
            },
            {
              step: '3',
              title: 'Every output matches you',
              desc: 'Articles, videos, social posts, newsletters — everything Canvas generates passes through Imprint. Your brand sounds like you wrote it.',
            },
          ].map((card) => (
            <div
              key={card.step}
              className="rounded-[10px] border-t-[3px] border-marketing-red bg-white p-[32px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]"
            >
              <span className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold leading-none text-marketing-red">
                {card.step}
              </span>
              <h3 className="mt-[24px] font-['Saira_Semi_Condensed',sans-serif] text-[20px] font-bold text-marketing-navy">
                {card.title}
              </h3>
              <p className="mt-[12px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] text-[#3D3D56]">
                {card.desc}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ── Corporate voice ── */}
      <FeatureRow
        title="Corporate voice and personal voices"
        description="Imprint can learn your company's brand voice AND individual voices. Your CEO, your CMO, your leaders. Each gets their own voice profile."
        imageSrc="/marketing/platform/imprint/illust-feature-1.png"
        imageAlt="Corporate voice and personal voices"
        bgColor="#FFEEED"
      />

      {/* ── Visual guidelines ── */}
      <FeatureRow
        title="Visual guidelines, not just written voice"
        description="Imprint doesn't stop at words. It stores your visual templates, color palettes, layout preferences, and editorial standards. Every output is on-brand visually and verbally."
        imageSrc="/marketing/platform/imprint/illust-feature-2.png"
        imageAlt="Visual guidelines"
        imagePosition="left"
        bgColor="#FFEEED"
      />

      {/* ── Gets better over time ── */}
      <FeatureRow
        title="Gets better over time"
        description="Every piece of feedback, every edit your team makes, trains Imprint to be more accurate. The more you use A47, the more it sounds like you."
        imageSrc="/marketing/platform/imprint/illust-feature-3.png"
        imageAlt="Gets better over time"
        bgColor="#FFEEED"
      />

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
