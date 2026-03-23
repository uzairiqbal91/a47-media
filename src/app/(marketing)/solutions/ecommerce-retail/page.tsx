import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'E-Commerce & Retail' }

export default function EcommerceRetailPage() {
  return (
    <div className="overflow-hidden bg-[#FAFAFC]">
      {/* =========================================================
          SECTION 1: Hero
          ========================================================= */}
      <section className="bg-[#FFF6E6]">
        <div className="mx-auto max-w-[1200px] px-6 pt-[80px] pb-[60px] lg:px-8">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:items-start lg:gap-16">
            {/* Left text */}
            <div className="flex-1 text-center lg:text-left">
              <span className="inline-block rounded-full bg-[#FFE4A0] px-[20px] py-[6px] font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                E-commerce & Retail
              </span>

              <h1 className="mt-[20px] font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.05] tracking-[-1px] text-[#12122E] lg:text-[64px] lg:tracking-[-1.7px]">
                Every product. Every channel. Automatically.
              </h1>

              <p className="mt-[20px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
                A47 generates product content, campaign visuals, and social posts
                at scale. From your catalogue data, in your brand voice, published
                across every platform.
              </p>

              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90"
              >
                Get a Retail Roadmap
              </Link>
            </div>

            {/* Right placeholder illustration */}
            <div className="flex flex-1 items-center justify-center">
              <div className="flex h-[280px] w-full max-w-[480px] items-center justify-center rounded-[16px] bg-[#FFE4A0] lg:h-[360px]">
                <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#B89A3E]">
                  Illustration
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 2: Problem
          ========================================================= */}
      <section className="py-[80px] lg:py-[120px]">
        <div className="mx-auto max-w-[860px] px-6 text-center lg:px-8">
          <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[32px] font-bold leading-[1.1] tracking-[-0.5px] text-[#12122E] lg:text-[64px] lg:tracking-[-1.7px]">
            Your catalogue grows faster than your content team.
          </h2>

          <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
            New products drop weekly. Each one needs product descriptions, social
            posts, campaign visuals, email features, and marketplace listings.
            Your content team is producing marketing materials. Your budgets are
            short. Your competitors are shipping faster with smaller teams.
          </p>
        </div>
      </section>

      {/* =========================================================
          SECTION 3: Feature — Canvas
          ========================================================= */}
      <section className="py-[60px] lg:py-[80px]">
        <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
          <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
            {/* Placeholder visual */}
            <div className="flex h-[260px] w-full items-center justify-center rounded-[16px] bg-[#F0F0F5] lg:h-[340px] lg:flex-1">
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#9B9BAF]">
                Illustration
              </span>
            </div>

            {/* Text */}
            <div className="flex-1 text-center lg:text-left">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[28px] font-bold leading-[1.15] text-[#12122E] lg:text-[40px]">
                Canvas: Product content at scale
              </h3>

              <p className="mt-[16px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
                Feed Canvas your product data, descriptions, images and it
                generates social posts, stories, ads, and marketing for every
                marketplace, listings, and e-commerce contents for every
                marketplace natively.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 4: Feature — Imprint
          ========================================================= */}
      <section className="py-[60px] lg:py-[80px]">
        <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
          <div className="flex flex-col-reverse items-center gap-10 lg:flex-row lg:gap-16">
            {/* Text */}
            <div className="flex-1 text-center lg:text-left">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[28px] font-bold leading-[1.15] text-[#12122E] lg:text-[40px]">
                Imprint: Brand consistency across every touchpoint
              </h3>

              <p className="mt-[16px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
                Whether it&apos;s your website, Instagram, email, or an article,
                Imprint ensures consistent brand voice, visual standards, and
                tone. No manual QA.
              </p>
            </div>

            {/* Placeholder visual */}
            <div className="flex h-[260px] w-full items-center justify-center rounded-[16px] bg-[#F0F0F5] lg:h-[340px] lg:flex-1">
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#9B9BAF]">
                Illustration
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 5: Feature — Resonance
          ========================================================= */}
      <section className="py-[60px] lg:py-[80px]">
        <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
          <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
            {/* Placeholder visual */}
            <div className="flex h-[260px] w-full items-center justify-center rounded-[16px] bg-[#F0F0F5] lg:h-[340px] lg:flex-1">
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#9B9BAF]">
                Illustration
              </span>
            </div>

            {/* Text */}
            <div className="flex-1 text-center lg:text-left">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[28px] font-bold leading-[1.15] text-[#12122E] lg:text-[40px]">
                Resonance: Every platform, correctly formatted
              </h3>

              <p className="mt-[16px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
                Product posts hit your website, social channels, email list, and
                marketplaces simultaneously. Each platform gets the right format,
                the right dimensions, the right copy for it.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 6: Feature — Corecast
          ========================================================= */}
      <section className="py-[60px] lg:py-[80px]">
        <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
          <div className="flex flex-col-reverse items-center gap-10 lg:flex-row lg:gap-16">
            {/* Text */}
            <div className="flex-1 text-center lg:text-left">
              <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[28px] font-bold leading-[1.15] text-[#12122E] lg:text-[40px]">
                Corecast: Competitor and trend monitoring
              </h3>

              <p className="mt-[16px] max-w-[520px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
                Track competitor pricing, product launches, and market trends in
                real time. Corecast surfaces intelligence your merchandising team
                can act on before your competitors.
              </p>
            </div>

            {/* Placeholder visual */}
            <div className="flex h-[260px] w-full items-center justify-center rounded-[16px] bg-[#F0F0F5] lg:h-[340px] lg:flex-1">
              <span className="font-['Montserrat',sans-serif] text-[14px] font-medium text-[#9B9BAF]">
                Illustration
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 7: Stats Row
          ========================================================= */}
      <section className="py-[60px] lg:py-[100px]">
        <div className="mx-auto max-w-[1200px] px-6 lg:px-8">
          <div className="grid gap-6 md:grid-cols-3">
            {/* Stat 1 */}
            <div className="rounded-[10px] bg-[#FFF6E6] p-[32px]">
              <h4 className="font-['Saira_Semi_Condensed',sans-serif] text-[22px] font-bold leading-[1.2] text-[#12122E] lg:text-[26px]">
                100+ product posts per month without a content team
              </h4>
              <p className="mt-[12px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[22px] text-[#3D3D4E]">
                Canvas generates social content from catalogue data. Resonance
                distributes everywhere.
              </p>
            </div>

            {/* Stat 2 */}
            <div className="rounded-[10px] bg-[#FFF6E6] p-[32px]">
              <h4 className="font-['Saira_Semi_Condensed',sans-serif] text-[22px] font-bold leading-[1.2] text-[#12122E] lg:text-[26px]">
                Product launches across 6 platforms in one click
              </h4>
              <p className="mt-[12px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[22px] text-[#3D3D4E]">
                New drops get social channels, publication, and marketplace
                simultaneously.
              </p>
            </div>

            {/* Stat 3 */}
            <div className="rounded-[10px] bg-[#FFF6E6] p-[32px]">
              <h4 className="font-['Saira_Semi_Condensed',sans-serif] text-[22px] font-bold leading-[1.2] text-[#12122E] lg:text-[26px]">
                Seasonal campaigns produced in hours, not weeks
              </h4>
              <p className="mt-[12px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[22px] text-[#3D3D4E]">
                Feed Canvas the campaign brief + your catalogue and it generates
                every piece of creative.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 8: Bottom CTA
          ========================================================= */}
      <section className="bg-[#D5BAFF]">
        <div className="mx-auto max-w-[800px] px-6 py-[80px] text-center lg:py-[100px] lg:px-8">
          <span className="inline-block rounded-full bg-[#C49EFF] px-[20px] py-[6px] font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
            Get Started
          </span>

          <h2 className="mt-[20px] font-['Saira_Semi_Condensed',sans-serif] text-[32px] font-bold leading-[1.1] tracking-[-0.5px] text-[#12122E] lg:text-[48px] lg:tracking-[-1px]">
            See how we can help your Brand
          </h2>

          <p className="mt-[16px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[26px] text-[#3D3D4E]">
            Bring your sources, your brand guidelines, and your toughest content
            challenge. We&apos;ll show you what A47 produces in your voice,
            across every format, published everywhere.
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
