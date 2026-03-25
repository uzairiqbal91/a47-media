import type { Metadata } from 'next'
import Link from 'next/link'
import Image from 'next/image'

export const metadata: Metadata = { title: 'Corporate & Enterprise' }

export default function CorporateEnterprisePage() {
  return (
    <div className="min-h-screen bg-marketing-bg">
      {/* ============================================
          HERO
          ============================================ */}
      <section className="bg-[#C8F0D8]">
        <div className="mx-auto flex max-w-7xl flex-col items-center gap-4 px-5 py-[80px] sm:px-8 md:px-12 lg:flex-row lg:px-24">
          {/* Left text */}
          <div className="flex w-full flex-col gap-8 lg:w-[721px] lg:shrink-0">
            <div className="inline-flex self-start rounded-[20px] bg-white px-6 py-2">
              <span className="font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 text-[#E7463C]">
                Corporate &amp; Enterprise
              </span>
            </div>

            <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] text-black md:text-4xl lg:text-5xl xl:text-6xl">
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
                className="inline-flex w-full items-center justify-center rounded-[8px] border border-marketing-navy bg-marketing-surface-light px-8 py-3 font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 tracking-[0.24px] text-marketing-navy shadow-[0px_10px_15px_-3px_rgba(175,176,188,0.2),0px_4px_6px_-4px_rgba(175,176,188,0.2)] transition-opacity hover:opacity-90 sm:w-auto md:px-12 lg:px-16"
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
      <section className="bg-marketing-bg py-24">
        <div className="mx-auto flex max-w-[960px] items-center justify-center bg-white px-6 py-[80px] sm:px-12">
          <div className="flex flex-1 flex-col gap-6 items-start">
            <h2 className="w-full text-center font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] text-black md:text-4xl lg:text-5xl xl:text-6xl">
              The board keeps asking about your digital presence.
            </h2>
            <div className="flex w-full items-center justify-center px-4 sm:px-10">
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
      <section className="bg-white px-5 py-24 sm:px-8 md:px-12 lg:px-24">
        <div className="mx-auto flex max-w-6xl flex-col gap-2">
          {/* Imprint: text left, image right */}
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
                Imprint: Executive thought leadership
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                Learns your CEO&apos;s voice from interviews and speeches.
                Generates and posts daily content. Sounds like them because it
                was trained on them. Works for any C-suite executive.
              </p>
            </div>
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#C8F0D8] pb-4 md:h-80 lg:h-[400px]">
              <Image
                src="/marketing/solutions/corporate-enterprise/imprint.png"
                alt="Imprint executive thought leadership"
                width={384}
                height={384}
              />
            </div>
          </div>

          {/* Canvas: image left, text right */}
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#C8F0D8] pb-4 md:h-80 lg:h-[400px]">
              <Image
                src="/marketing/solutions/corporate-enterprise/canvas.png"
                alt="Canvas external comms and PR"
                width={300}
                height={300}
              />
            </div>
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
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
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
                Resonance: Social media management
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                Consistent, on-brand social across every platform. Generated
                from existing content, scheduled automatically, formatted
                correctly. Your team curates instead of creates.
              </p>
            </div>
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#C8F0D8] pb-4 md:h-80 lg:h-[400px]">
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
        className="px-5 py-[120px] sm:px-8 md:px-12 lg:px-24"
        style={{
          backgroundImage:
            'linear-gradient(180deg, rgba(200,240,216,0) 0%, #C8F0D8 20%, #C8F0D8 80%, rgba(200,240,216,0) 100%)',
        }}
      >
        <div className="mx-auto flex max-w-6xl flex-col gap-6 md:flex-row">
          <div className="flex flex-1 flex-col self-stretch overflow-hidden rounded-[10px] bg-white py-10 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="flex flex-col gap-6 items-center justify-center px-4">
              <h3 className="w-full font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-marketing-navy">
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
              <h3 className="w-full font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-marketing-navy">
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
              <h3 className="w-full font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-marketing-navy">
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
      <section className="relative overflow-hidden px-5 py-[80px] sm:px-8 md:px-12 lg:px-24">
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
          <div className="flex w-full max-w-3xl flex-col items-center gap-6">
            {/* Get Started pill */}
            <div className="rounded-[20px] border border-black bg-marketing-navy px-6 py-2">
              <span className="font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 text-white">
                Get Started
              </span>
            </div>

            {/* Heading + description on white */}
            <div className="flex flex-col items-center">
              <div className="bg-white px-[29px] py-2">
                <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] text-black md:text-4xl lg:text-5xl xl:text-6xl">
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
            className="w-full rounded-[8px] bg-marketing-red px-8 py-3 text-center font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 tracking-[0.24px] text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90 sm:w-auto md:px-12 lg:px-16"
          >
            Get a Demo
          </Link>
        </div>
      </section>
    </div>
  )
}
