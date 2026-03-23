import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Imprint' }

const steps = [
  {
    number: '1',
    title: 'Feed it your content',
    description:
      'Upload writing samples, paste a URL, point it at your social profiles, or share interview transcripts. Imprint ingests it all.',
  },
  {
    number: '2',
    title: 'It extracts your voice',
    description:
      'Tone, vocabulary, sentence structure, personality, formality level. Imprint builds a complete voice profile unique to your brand.',
  },
  {
    number: '3',
    title: 'Every output matches you',
    description:
      'Articles, videos, social posts, newsletters — everything Canvas generates passes through Imprint. Your brand sounds like you wrote it.',
  },
]

export default function ImprintPage() {
  return (
    <div className="overflow-hidden bg-[#FAFAFC]">
      {/* =========================================================
          SECTION 1: Hero
          ========================================================= */}
      <section className="bg-[#FFEEED]">
        <div className="mx-auto max-w-[1280px] px-6 pt-[80px] pb-[60px] lg:px-8">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:items-center lg:gap-16">
            {/* Text */}
            <div className="flex-1">
              <span className="inline-block rounded-full bg-[#FFB3B0] px-[20px] py-[6px] font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                Imprint
              </span>

              <h1 className="mt-[24px] font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold leading-[44px] tracking-[-1px] text-[#12122E] lg:text-[64px] lg:leading-[67px] lg:tracking-[-1.7px]">
                Your voice. Learned. Applied. Everywhere.
              </h1>

              <p className="mt-[20px] max-w-[540px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3A3A4A]">
                Imprint analyzes your existing content and extracts your brand
                voice, tone, vocabulary, style, personality. Then it applies that
                voice to everything A47 generates.
              </p>

              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            {/* Illustration placeholder */}
            <div className="flex flex-1 items-center justify-center">
              <div className="flex h-[300px] w-full max-w-[480px] items-center justify-center rounded-[16px] bg-[#FFD6D4] lg:h-[400px]">
                <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#12122E]/40">
                  Illustration
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 2: 3-Step Process
          ========================================================= */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-[1280px] px-6 py-[80px] lg:px-8 lg:py-[120px]">
          <div className="grid gap-8 md:grid-cols-3">
            {steps.map((step) => (
              <div
                key={step.number}
                className="rounded-[12px] border-t-[3px] border-[#FF3C51] bg-white p-[32px] shadow-[0px_1px_3px_0px_rgba(0,0,0,0.06)]"
              >
                <span className="font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold leading-none text-[#FF3C51]">
                  {step.number}
                </span>
                <h3 className="mt-[16px] font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold leading-[30px] text-[#12122E]">
                  {step.title}
                </h3>
                <p className="mt-[12px] font-['Montserrat',sans-serif] text-[15px] font-medium leading-[24px] text-[#3A3A4A]">
                  {step.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 3: Feature Row — text left, illustration right
          ========================================================= */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-[1280px] px-6 py-[60px] lg:px-8 lg:py-[100px]">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:gap-16">
            <div className="flex-1">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] tracking-[-0.8px] text-[#12122E] lg:text-[64px] lg:leading-[67px] lg:tracking-[-1.7px]">
                Corporate voice and personal voices
              </h2>
              <p className="mt-[20px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3A3A4A]">
                Imprint can learn your company&apos;s brand voice AND individual
                voices. Your CEO, your CMO, your leaders. Each gets their own
                voice profile.
              </p>
            </div>
            <div className="flex flex-1 items-center justify-center">
              <div className="flex h-[280px] w-full max-w-[480px] items-center justify-center rounded-[16px] bg-[#F0F0F5] lg:h-[360px]">
                <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#12122E]/40">
                  Illustration
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 4: Feature Row — illustration left, text right
          ========================================================= */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-[1280px] px-6 py-[60px] lg:px-8 lg:py-[100px]">
          <div className="flex flex-col-reverse items-center gap-12 lg:flex-row lg:gap-16">
            <div className="flex flex-1 items-center justify-center">
              <div className="flex h-[280px] w-full max-w-[480px] items-center justify-center rounded-[16px] bg-[#F0F0F5] lg:h-[360px]">
                <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#12122E]/40">
                  Illustration
                </span>
              </div>
            </div>
            <div className="flex-1">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] tracking-[-0.8px] text-[#12122E] lg:text-[64px] lg:leading-[67px] lg:tracking-[-1.7px]">
                Visual guidelines, not just written voice
              </h2>
              <p className="mt-[20px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3A3A4A]">
                Imprint doesn&apos;t stop at words. It stores your visual
                templates, color palettes, layout preferences, and editorial
                standards. Every output is on-brand visually and verbally.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 5: Feature Row — text left, illustration right
          ========================================================= */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-[1280px] px-6 py-[60px] lg:px-8 lg:py-[100px]">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:gap-16">
            <div className="flex-1">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] tracking-[-0.8px] text-[#12122E] lg:text-[64px] lg:leading-[67px] lg:tracking-[-1.7px]">
                Gets better over time
              </h2>
              <p className="mt-[20px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3A3A4A]">
                Every piece of feedback, every edit your team makes, trains
                Imprint to be more accurate. The more you use A47, the more it
                sounds like you.
              </p>
            </div>
            <div className="flex flex-1 items-center justify-center">
              <div className="flex h-[280px] w-full max-w-[480px] items-center justify-center rounded-[16px] bg-[#F0F0F5] lg:h-[360px]">
                <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#12122E]/40">
                  Illustration
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 6: CTA
          ========================================================= */}
      <section className="bg-[#FAFAFC]">
        <div className="mx-auto max-w-[1280px] px-6 py-[60px] lg:px-8 lg:py-[100px]">
          <div className="flex flex-col items-center rounded-[24px] bg-[#D5BAFF] px-6 py-[60px] text-center lg:px-[80px] lg:py-[80px]">
            <span className="inline-block rounded-full bg-white/40 px-[20px] py-[6px] font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
              Get Started
            </span>

            <h2 className="mt-[24px] font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] tracking-[-0.8px] text-[#12122E] lg:text-[48px] lg:leading-[52px] lg:tracking-[-1.2px]">
              See how Imprint learns your voice.
            </h2>

            <p className="mt-[16px] max-w-[560px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3A3A4A]">
              Share your website or a writing sample. We&apos;ll show you what
              A47 produces in your tone.
            </p>

            <Link
              href="/contact"
              className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90"
            >
              Get a Brand Audit
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
