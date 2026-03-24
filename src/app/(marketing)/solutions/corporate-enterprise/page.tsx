import type { Metadata } from 'next'
import Link from 'next/link'
import Image from 'next/image'

export const metadata: Metadata = { title: 'Corporate & Enterprise' }

export default function CorporateEnterprisePage() {
  return (
    <div className="min-h-screen bg-[#FAFAFC]">
      {/* ============================================
          HERO
          ============================================ */}
      <section className="bg-[#C8F0D8]">
        <div className="mx-auto flex max-w-[1371px] flex-col items-center gap-4 px-6 py-[80px] md:px-[100px] lg:flex-row">
          {/* Left text */}
          <div className="flex w-full flex-col gap-8 lg:w-[721px] lg:shrink-0">
            <div className="inline-flex self-start rounded-[20px] bg-white px-6 py-2">
              <span className="font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 text-[#E7463C]">
                Corporate &amp; Enterprise
              </span>
            </div>

            <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[67px] tracking-[-1.77px] text-black md:text-[48px] lg:text-[64px]">
              Your brand. Every channel. Zero bottleneck.
            </h1>

            <p className="font-['Montserrat',sans-serif] text-[20px] font-medium leading-7 text-black">
              A47 handles executive thought leadership, external
              communications, PR content, and social media management
              automatically, on-brand, at scale.
            </p>

            <div>
              <Link
                href="/contact"
                className="inline-flex items-center justify-center rounded-[8px] border border-[#12122E] bg-[#F5F6FC] px-[80px] py-3 font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 tracking-[0.24px] text-[#12122E] shadow-[0px_10px_15px_-3px_rgba(175,176,188,0.2),0px_4px_6px_-4px_rgba(175,176,188,0.2)] transition-opacity hover:opacity-90"
              >
                Get an Enterprise Roadmap
              </Link>
            </div>
          </div>

          {/* Right hero image */}
          <div className="relative h-[300px] w-full md:h-[412px] lg:w-[621px] lg:shrink-0">
            <Image
              src="/marketing/solutions/corporate-enterprise/hero.png"
              alt="Corporate enterprise illustration"
              fill
              priority
              sizes="(max-width: 1024px) 100vw, 621px"
              className="object-cover"
            />
          </div>
        </div>
      </section>

      {/* ============================================
          PROBLEM STATEMENT
          ============================================ */}
      <section className="bg-[#FAFAFC] py-24">
        <div className="mx-auto flex max-w-[960px] items-center justify-center bg-white px-12 py-[80px]">
          <div className="flex flex-1 flex-col gap-6 items-start">
            <h2 className="w-full text-center font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.77px] text-black">
              The board keeps asking about your digital presence.
            </h2>
            <div className="flex w-full items-center justify-center px-10">
              <p className="text-center font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
                Your CEO should post daily but doesn&apos;t have time. Your
                comms team is stretched across press releases, investor updates,
                and social — all manually. External messaging is inconsistent
                because three teams and two agencies produce it without a single
                system. Every quarter, the same question: why doesn&apos;t our
                presence match our position?
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================
          FEATURE SECTIONS (on white background)
          ============================================ */}
      <section className="bg-white px-6 py-24 md:px-[100px] lg:px-[185px]">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-2">
          {/* Imprint: text left, image right */}
          <div className="flex flex-col items-center justify-center gap-[60px] py-8 lg:flex-row">
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.77px]">
                Imprint: Executive thought leadership
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                Learns your CEO&apos;s voice from interviews and speeches.
                Generates and posts daily content. Sounds like them because it
                was trained on them. Works for any C-suite executive.
              </p>
            </div>
            <div className="flex flex-1 h-[400px] items-center justify-center overflow-hidden rounded-[10px] bg-[#C8F0D8] pb-4">
              <Image
                src="/marketing/solutions/corporate-enterprise/imprint.png"
                alt="Imprint executive thought leadership"
                width={384}
                height={384}
              />
            </div>
          </div>

          {/* Canvas: image left, text right */}
          <div className="flex flex-col items-center justify-center gap-[60px] py-8 lg:flex-row">
            <div className="flex flex-1 h-[400px] items-center justify-center overflow-hidden rounded-[10px] bg-[#C8F0D8] pb-4">
              <Image
                src="/marketing/solutions/corporate-enterprise/canvas.png"
                alt="Canvas external comms and PR"
                width={300}
                height={300}
              />
            </div>
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.77px]">
                Canvas: External comms and PR
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                Press releases, media statements, investor updates, event
                recaps. Generated in your corporate voice, formatted to brand
                templates. No more briefing agencies.
              </p>
            </div>
          </div>

          {/* Resonance: text left, image right */}
          <div className="flex flex-col items-center justify-center gap-[60px] py-8 lg:flex-row">
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.77px]">
                Resonance: Social media management
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                Consistent, on-brand social across every platform. Generated
                from existing content, scheduled automatically, formatted
                correctly. Your team curates instead of creates.
              </p>
            </div>
            <div className="flex flex-1 h-[400px] items-center justify-center overflow-hidden rounded-[10px] bg-[#C8F0D8] pb-4">
              <Image
                src="/marketing/solutions/corporate-enterprise/resonance.png"
                alt="Resonance social media management"
                width={350}
                height={350}
              />
            </div>
          </div>
        </div>
      </section>

      {/* ============================================
          STATS ROW
          ============================================ */}
      <section
        className="py-[120px]"
        style={{
          backgroundImage:
            'linear-gradient(180deg, rgba(200,240,216,0) 0%, #C8F0D8 20%, #C8F0D8 80%, rgba(200,240,216,0) 100%)',
        }}
      >
        <div className="mx-auto flex max-w-[1244px] flex-col gap-6 md:flex-row">
          <div className="flex flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-white py-10 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="flex flex-col gap-6 items-center justify-center px-4">
              <h3 className="w-full font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-[#12122E]">
                CEO thought leader with zero time
              </h3>
              <p className="font-['Montserrat',sans-serif] text-[17px] font-normal leading-[27.6px] text-[#4A5565]">
                Imprint cloned their voice from keynotes. Five posts per week.
                Engagement tripled in 3 months.
              </p>
            </div>
          </div>

          <div className="flex flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-white py-10 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="flex flex-col gap-6 items-center justify-center px-4">
              <h3 className="w-full font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-[#12122E]">
                Comms team: creators to editors
              </h3>
              <p className="font-['Montserrat',sans-serif] text-[17px] font-normal leading-[27.6px] text-[#4A5565]">
                Studio handles first drafts for all departments. Turnaround
                from 5 days to same-day.
              </p>
            </div>
          </div>

          <div className="flex flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-white py-10 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="flex flex-col gap-6 items-center justify-center px-4">
              <h3 className="w-full font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-[#12122E]">
                Three agencies replaced by one platform
              </h3>
              <p className="font-['Montserrat',sans-serif] text-[17px] font-normal leading-[27.6px] text-[#4A5565]">
                PR + social + content agencies = $150K/year. A47 consolidated
                all three. Same output. One vendor.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================
          CTA SECTION
          ============================================ */}
      <section className="relative overflow-hidden px-6 py-[80px] md:px-[100px]">
        {/* Background */}
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          <div className="absolute inset-0 bg-[#C8F0D8]" />
          <div
            className="absolute inset-0 opacity-10"
            style={{
              backgroundImage: 'linear-gradient(to right, #12122E 1px, transparent 1px), linear-gradient(to bottom, #12122E 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
          />
        </div>

        <div className="relative flex flex-col items-center gap-6">
          <div className="flex w-[777px] flex-col items-center gap-6">
            {/* Get Started pill */}
            <div className="rounded-[20px] border border-black bg-[#12122E] px-6 py-2">
              <span className="font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 text-white">
                Get Started
              </span>
            </div>

            {/* Heading + description on white */}
            <div className="flex flex-col items-center">
              <div className="bg-white px-[29px] py-2">
                <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.77px] text-black">
                  See how A47 would
                  <br />
                  transform your company.
                </h2>
              </div>
              <div className="w-full bg-white px-[22px] py-[9px]">
                <p className="text-center font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
                  Bring your sources, your brand guidelines, and your toughest
                  content challenge. We&apos;ll show you what A47 produces. In
                  your voice, across every format, published everywhere.
                </p>
              </div>
            </div>
          </div>

          <Link
            href="/contact"
            className="rounded-[8px] bg-[#FF3C51] px-[80px] py-3 font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 tracking-[0.24px] text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90"
          >
            Get a Demo
          </Link>
        </div>
      </section>
    </div>
  )
}
