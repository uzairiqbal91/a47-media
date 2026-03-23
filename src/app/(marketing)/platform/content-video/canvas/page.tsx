import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Canvas' }

export default function CanvasPage() {
  return (
    <div className="overflow-hidden bg-[#FAFAFC]">
      {/* =========================================================
          SECTION 1: Hero
          ========================================================= */}
      <section className="bg-[#F4EDFF]">
        <div className="mx-auto max-w-[1200px] px-6 pt-[80px] pb-[60px] lg:px-8">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:items-start lg:gap-16">
            {/* Left text */}
            <div className="flex-1 text-center lg:text-left">
              <span className="inline-block rounded-full bg-[#D5BAFF] px-[20px] py-[6px] font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                Canvas
              </span>

              <h1 className="mt-[20px] font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.05] tracking-[-1px] text-[#12122E] lg:text-[64px] lg:tracking-[-1.7px]">
                One input. Seven formats. Seconds.
              </h1>

              <p className="mt-[20px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E] lg:text-[16px]">
                Canvas takes any source — a URL, a brief, a document and
                generates video, podcasts, articles, carousels, newsletters,
                short-form, and long-form content. In your brand voice. Using
                your templates.
              </p>

              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            {/* Right placeholder illustration */}
            <div className="flex flex-1 items-center justify-center">
              <div className="flex h-[280px] w-full max-w-[480px] items-center justify-center rounded-[16px] bg-[#E8D9FF] lg:h-[360px]">
                <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#7C5CBF]">
                  Illustration
                </span>
              </div>
            </div>
          </div>

          {/* Search bar mockup */}
          <div className="mx-auto mt-[48px] max-w-[680px]">
            <div className="flex items-center gap-3 rounded-[12px] border border-[#D5BAFF] bg-white px-[20px] py-[14px] shadow-[0px_4px_12px_rgba(0,0,0,0.06)]">
              <svg
                width="20"
                height="20"
                viewBox="0 0 20 20"
                fill="none"
                className="shrink-0 text-[#9B8ABF]"
              >
                <circle
                  cx="9"
                  cy="9"
                  r="6"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <path
                  d="M14 14L18 18"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#9B8ABF]">
                Paste a URL, upload a document, or describe your content...
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 2: Format Icons Row
          ========================================================= */}
      <section className="bg-[#FAFAFC] py-[80px] lg:py-[120px]">
        <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
          <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.05] tracking-[-1px] text-[#12122E] lg:text-[64px] lg:tracking-[-1.7px]">
            Every format your content operation needs
          </h2>

          <div className="mt-[48px] flex flex-wrap items-start justify-center gap-8 lg:gap-12">
            {[
              'Video',
              'Podcast',
              'Article',
              'Carousel',
              'Newsletter',
              'Short-form',
              'Long-Form',
            ].map((format) => (
              <div
                key={format}
                className="flex flex-col items-center gap-[10px]"
              >
                <div className="flex h-[48px] w-[48px] items-center justify-center rounded-full bg-[#F4EDFF]">
                  <div className="h-[20px] w-[20px] rounded-[4px] bg-[#D5BAFF]" />
                </div>
                <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#12122E]">
                  {format}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 3: Feature — Feed any input (text left, illustration right)
          ========================================================= */}
      <section className="bg-[#FAFAFC] py-[60px] lg:py-[100px]">
        <div className="mx-auto flex max-w-[1200px] flex-col items-center gap-12 px-6 lg:flex-row lg:gap-16 lg:px-8">
          <div className="flex-1 text-center lg:text-left">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.05] tracking-[-1px] text-[#12122E] lg:text-[64px] lg:tracking-[-1.7px]">
              Feed any input
            </h2>
            <p className="mt-[20px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
              A news article, a product page, a meeting transcript, a competitor
              report. Canvas treats any source as raw material. No reformatting
              required.
            </p>
          </div>

          <div className="flex flex-1 items-center justify-center">
            <div className="flex h-[260px] w-full max-w-[480px] items-center justify-center rounded-[16px] bg-[#F4EDFF] lg:h-[340px]">
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#7C5CBF]">
                Illustration
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 4: Feature — Templates (illustration left, text right)
          ========================================================= */}
      <section className="bg-[#FAFAFC] py-[60px] lg:py-[100px]">
        <div className="mx-auto flex max-w-[1200px] flex-col items-center gap-12 px-6 lg:flex-row-reverse lg:gap-16 lg:px-8">
          <div className="flex-1 text-center lg:text-left">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.05] tracking-[-1px] text-[#12122E] lg:text-[64px] lg:tracking-[-1.7px]">
              Templates and brand voice applied automatically
            </h2>
            <p className="mt-[20px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
              Every output uses your templates, your visual identity, and your
              brand voice via Imprint. No manual styling. No brand
              inconsistency.
            </p>
          </div>

          <div className="flex flex-1 items-center justify-center">
            <div className="flex h-[260px] w-full max-w-[480px] items-center justify-center rounded-[16px] bg-[#F4EDFF] lg:h-[340px]">
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#7C5CBF]">
                Illustration
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 5: Feature — Ready to publish (text left, illustration right)
          ========================================================= */}
      <section className="bg-[#FAFAFC] py-[60px] lg:py-[100px]">
        <div className="mx-auto flex max-w-[1200px] flex-col items-center gap-12 px-6 lg:flex-row lg:gap-16 lg:px-8">
          <div className="flex-1 text-center lg:text-left">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.05] tracking-[-1px] text-[#12122E] lg:text-[64px] lg:tracking-[-1.7px]">
              Ready to publish or ready to review
            </h2>
            <p className="mt-[20px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
              Configure Canvas for full automation or editorial oversight.
              Content can publish directly via Resonance or queue for your
              team&apos;s review. You choose the workflow.
            </p>
          </div>

          <div className="flex flex-1 items-center justify-center">
            <div className="flex h-[260px] w-full max-w-[480px] items-center justify-center rounded-[16px] bg-[#F4EDFF] lg:h-[340px]">
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#7C5CBF]">
                Illustration
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 6: CTA
          ========================================================= */}
      <section className="bg-[#D5BAFF]">
        <div className="mx-auto max-w-[1200px] px-6 py-[80px] text-center lg:px-8 lg:py-[120px]">
          <span className="inline-block rounded-full border border-[#12122E]/20 bg-white/30 px-[20px] py-[6px] font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
            Get Started
          </span>

          <h2 className="mt-[20px] font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.05] tracking-[-1px] text-[#12122E] lg:text-[64px] lg:tracking-[-1.7px]">
            See what Canvas produces from your sources.
          </h2>

          <p className="mt-[16px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E] lg:text-[18px]">
            Bring a URL. We&apos;ll generate every format in your brand voice.
          </p>

          <Link
            href="/contact"
            className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90"
          >
            Get a Demo
          </Link>
        </div>
      </section>
    </div>
  )
}
