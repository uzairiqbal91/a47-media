import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Corporate & Enterprise' }

export default function CorporateEnterprisePage() {
  return (
    <div className="overflow-hidden bg-[#FAFAFC]">
      {/* =========================================================
          SECTION 1: Hero
          ========================================================= */}
      <section className="bg-[#E4F1F3]">
        <div className="mx-auto max-w-[1280px] px-6 pt-[80px] pb-[80px] lg:px-8">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:items-center lg:justify-between">
            {/* Left content */}
            <div className="max-w-[640px]">
              <span className="inline-block rounded-full bg-[#A8D8D8] px-[20px] py-[6px] font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                Corporate &amp; Enterprise
              </span>

              <h1 className="mt-[24px] font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] tracking-[-1px] text-[#12122E] lg:text-[64px] lg:leading-[67px] lg:tracking-[-1.7px]">
                Your brand. Every channel. Zero bottleneck.
              </h1>

              <p className="mt-[20px] max-w-[540px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
                A47 handles executive thought leadership, external communications,
                PR content, and social media management — automatically, on-brand,
                at scale.
              </p>

              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[40px] py-[14px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90"
              >
                Get an Enterprise Roadmap
              </Link>
            </div>

            {/* Right placeholder illustration */}
            <div className="flex h-[300px] w-full max-w-[500px] items-center justify-center rounded-[16px] bg-[#C8E6E6] lg:h-[400px]">
              <div className="text-center">
                <div className="mx-auto mb-4 flex h-[80px] w-[80px] items-center justify-center rounded-full bg-[#A8D8D8]">
                  <svg
                    width="40"
                    height="40"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#12122E"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <rect x="2" y="3" width="20" height="14" rx="2" />
                    <path d="M8 21h8" />
                    <path d="M12 17v4" />
                    <path d="M7 8h2" />
                    <path d="M7 11h4" />
                  </svg>
                </div>
                <p className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#12122E]/60">
                  Illustration placeholder
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 2: Problem
          ========================================================= */}
      <section className="py-[80px] lg:py-[120px]">
        <div className="mx-auto max-w-[840px] px-6 text-center lg:px-8">
          <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[32px] font-bold leading-[36px] tracking-[-0.8px] text-[#12122E] lg:text-[64px] lg:leading-[67px] lg:tracking-[-1.7px]">
            The board keeps asking about your digital presence.
          </h2>

          <p className="mt-[28px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-[#3D3D4E]">
            Your CEO should post daily but doesn&apos;t have time. Your comms team
            is stretched across press releases, investor updates, and social — all
            manually. Content messaging is inconsistent because three teams and two
            agencies produce it without a single system. Every quarter, the same
            question: why doesn&apos;t our presence match our position?
          </p>
        </div>
      </section>

      {/* =========================================================
          SECTION 3: Feature — Imprint
          ========================================================= */}
      <section className="py-[60px] lg:py-[80px]">
        <div className="mx-auto max-w-[1280px] px-6 lg:px-8">
          <div className="flex flex-col items-center gap-12 lg:flex-row">
            {/* Left placeholder */}
            <div className="flex h-[280px] w-full items-center justify-center rounded-[16px] bg-[#F0F0F5] lg:h-[360px] lg:w-1/2">
              <div className="text-center">
                <div className="mx-auto mb-3 flex h-[60px] w-[60px] items-center justify-center rounded-full bg-[#E4F1F3]">
                  <svg
                    width="28"
                    height="28"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#12122E"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                </div>
                <p className="font-['Montserrat',sans-serif] text-[13px] font-medium text-[#12122E]/40">
                  Illustration
                </p>
              </div>
            </div>

            {/* Right content */}
            <div className="lg:w-1/2">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[28px] font-bold leading-[32px] text-[#12122E] lg:text-[40px] lg:leading-[44px]">
                Imprint: Executive thought leadership
              </h3>
              <p className="mt-[16px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-[#3D3D4E]">
                Learn your CEO&apos;s voice from interviews and speeches. Generates
                and posts daily content. Sounds like them because it was trained on
                them. Works for any C-suite executive.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 4: Feature — Canvas
          ========================================================= */}
      <section className="py-[60px] lg:py-[80px]">
        <div className="mx-auto max-w-[1280px] px-6 lg:px-8">
          <div className="flex flex-col-reverse items-center gap-12 lg:flex-row">
            {/* Left content */}
            <div className="lg:w-1/2">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[28px] font-bold leading-[32px] text-[#12122E] lg:text-[40px] lg:leading-[44px]">
                Canvas: External comms and PR
              </h3>
              <p className="mt-[16px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-[#3D3D4E]">
                Press releases, media statements, investor updates, event recaps.
                Generated in your corporate voice, formatted to brand templates. No
                more bottlenecking everything through one overworked comms team.
              </p>
            </div>

            {/* Right placeholder */}
            <div className="flex h-[280px] w-full items-center justify-center rounded-[16px] bg-[#F0F0F5] lg:h-[360px] lg:w-1/2">
              <div className="text-center">
                <div className="mx-auto mb-3 flex h-[60px] w-[60px] items-center justify-center rounded-full bg-[#E4F1F3]">
                  <svg
                    width="28"
                    height="28"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#12122E"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                    <polyline points="14 2 14 8 20 8" />
                    <line x1="16" y1="13" x2="8" y2="13" />
                    <line x1="16" y1="17" x2="8" y2="17" />
                  </svg>
                </div>
                <p className="font-['Montserrat',sans-serif] text-[13px] font-medium text-[#12122E]/40">
                  Illustration
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 5: Feature — Resonance
          ========================================================= */}
      <section className="py-[60px] lg:py-[80px]">
        <div className="mx-auto max-w-[1280px] px-6 lg:px-8">
          <div className="flex flex-col items-center gap-12 lg:flex-row">
            {/* Left placeholder */}
            <div className="flex h-[280px] w-full items-center justify-center rounded-[16px] bg-[#F0F0F5] lg:h-[360px] lg:w-1/2">
              <div className="text-center">
                <div className="mx-auto mb-3 flex h-[60px] w-[60px] items-center justify-center rounded-full bg-[#E4F1F3]">
                  <svg
                    width="28"
                    height="28"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="#12122E"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
                    <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                  </svg>
                </div>
                <p className="font-['Montserrat',sans-serif] text-[13px] font-medium text-[#12122E]/40">
                  Illustration
                </p>
              </div>
            </div>

            {/* Right content */}
            <div className="lg:w-1/2">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[28px] font-bold leading-[32px] text-[#12122E] lg:text-[40px] lg:leading-[44px]">
                Resonance: Social media management
              </h3>
              <p className="mt-[16px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-[#3D3D4E]">
                Consistent, on-brand social across every platform. Generated from
                existing content, refreshed automatically, formatted correctly. Your
                team curates instead of creates.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 6: Stats Row
          ========================================================= */}
      <section className="py-[60px] lg:py-[100px]">
        <div className="mx-auto max-w-[1280px] px-6 lg:px-8">
          <div className="grid gap-8 md:grid-cols-3">
            {/* Stat 1 */}
            <div className="rounded-[10px] bg-[#E4F1F3] p-[32px] lg:p-[40px]">
              <h4 className="font-['Saira_Semi_Condensed',sans-serif] text-[22px] font-bold leading-[28px] text-[#12122E] lg:text-[26px] lg:leading-[32px]">
                CEO thought leader with zero effort
              </h4>
              <p className="mt-[14px] font-['Montserrat',sans-serif] text-[15px] font-medium leading-[24px] text-[#3D3D4E]">
                Imprint clones their voice from keynote transcripts. Five posts per
                week. Engagement tripled. It&apos;s invisible.
              </p>
            </div>

            {/* Stat 2 */}
            <div className="rounded-[10px] bg-[#E4F1F3] p-[32px] lg:p-[40px]">
              <h4 className="font-['Saira_Semi_Condensed',sans-serif] text-[22px] font-bold leading-[28px] text-[#12122E] lg:text-[26px] lg:leading-[32px]">
                Comms team: creators to editors
              </h4>
              <p className="mt-[14px] font-['Montserrat',sans-serif] text-[15px] font-medium leading-[24px] text-[#3D3D4E]">
                Brand content that shifts for all departments. Canvas and from 5
                days to same-day.
              </p>
            </div>

            {/* Stat 3 */}
            <div className="rounded-[10px] bg-[#E4F1F3] p-[32px] lg:p-[40px]">
              <h4 className="font-['Saira_Semi_Condensed',sans-serif] text-[22px] font-bold leading-[28px] text-[#12122E] lg:text-[26px] lg:leading-[32px]">
                Three agencies replaced by one platform
              </h4>
              <p className="mt-[14px] font-['Montserrat',sans-serif] text-[15px] font-medium leading-[24px] text-[#3D3D4E]">
                PR + social + content agencies = $150k+. A47 consolidated all
                three. Same output at a fraction.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 7: CTA
          ========================================================= */}
      <section className="py-[60px] lg:py-[100px]">
        <div className="mx-auto max-w-[1280px] px-6 lg:px-8">
          <div className="rounded-[20px] bg-[#D5BAFF] px-[32px] py-[60px] text-center lg:px-[80px] lg:py-[80px]">
            <span className="inline-block rounded-full bg-white/40 px-[20px] py-[6px] font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
              Get Started
            </span>

            <h2 className="mt-[24px] font-['Saira_Semi_Condensed',sans-serif] text-[32px] font-bold leading-[36px] tracking-[-0.8px] text-[#12122E] lg:text-[48px] lg:leading-[52px] lg:tracking-[-1.2px]">
              See how A47 would transform your company.
            </h2>

            <p className="mx-auto mt-[20px] max-w-[680px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#12122E]/80">
              Bring your sources, your brand guidelines, and your toughest content
              challenge. We&apos;ll show you what A47 produces in your voice, across
              every format, published everywhere.
            </p>

            <Link
              href="/contact"
              className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[14px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90"
            >
              Get a Demo
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
