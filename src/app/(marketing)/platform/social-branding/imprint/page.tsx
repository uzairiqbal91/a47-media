import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Imprint' }

export default function ImprintPage() {
  return (
    <div className="bg-[#FAFAFC]">
      {/* ── Hero ── */}
      <section className="bg-[#FFEEED]">
        <div className="mx-auto max-w-[1571px] px-[100px] pt-[81px] pb-[80px]">
          <div className="flex items-start gap-[116px]">
            <div className="w-[721px] shrink-0">
              <span className="inline-block rounded-full bg-[#FFB3B0] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E]">
                Imprint
              </span>

              <h1 className="mt-[32px] font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.7664px] text-black">
                Your voice. Learned. Applied. Everywhere.
              </h1>

              <p className="mt-[32px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
                Imprint analyzes your existing content and extracts your brand
                voice, tone, vocabulary, style, personality. Then it applies that
                voice to everything A47 generates.
              </p>

              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            <div className="relative h-[412px] w-[621px] shrink-0 overflow-hidden rounded-[10px]">
              <Image
                src="/marketing/platform/imprint/hero-image.png"
                alt="Imprint brand voice analysis showing typography, colors, and voice profiles"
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
              className="rounded-[10px] border-t-[3px] border-[#FF3C51] bg-white p-[32px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]"
            >
              <span className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold leading-none text-[#FF3C51]">
                {card.step}
              </span>
              <h3 className="mt-[24px] font-['Saira_Semi_Condensed',sans-serif] text-[20px] font-bold text-[#12122E]">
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
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="w-[592px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Corporate voice and personal voices
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Imprint can learn your company&apos;s brand voice AND individual
              voices. Your CEO, your CMO, your leaders. Each gets their own
              voice profile.
            </p>
          </div>
          <div className="relative h-[400px] w-[592px] shrink-0 overflow-hidden rounded-[10px] bg-[#FFEEED]">
            <Image
              src="/marketing/platform/imprint/illust-feature-1.png"
              alt="Corporate voice and personal voices"
              fill
              className="object-contain"
            />
          </div>
        </div>
      </section>

      {/* ── Visual guidelines ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="relative h-[400px] w-[592px] shrink-0 overflow-hidden rounded-[10px] bg-[#FFEEED]">
            <Image
              src="/marketing/platform/imprint/illust-feature-2.png"
              alt="Visual guidelines, not just written voice"
              fill
              className="object-contain"
            />
          </div>
          <div className="w-[592px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Visual guidelines, not just written voice
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Imprint doesn&apos;t stop at words. It stores your visual
              templates, color palettes, layout preferences, and editorial
              standards. Every output is on-brand visually and verbally.
            </p>
          </div>
        </div>
      </section>

      {/* ── Gets better over time ── */}
      <section className="mx-auto max-w-[1571px] px-[100px] py-[90px]">
        <div className="flex items-center gap-[60px]">
          <div className="w-[592px] shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] text-black">
              Gets better over time
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Every piece of feedback, every edit your team makes, trains
              Imprint to be more accurate. The more you use A47, the more it
              sounds like you.
            </p>
          </div>
          <div className="relative h-[400px] w-[592px] shrink-0 overflow-hidden rounded-[10px] bg-[#FFEEED]">
            <Image
              src="/marketing/platform/imprint/illust-feature-3.png"
              alt="Gets better over time"
              fill
              className="object-contain"
            />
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
