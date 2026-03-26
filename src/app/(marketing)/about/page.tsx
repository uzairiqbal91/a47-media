import type { Metadata } from 'next'
import Image from 'next/image'

export const metadata: Metadata = { title: 'About Us' }

export default function AboutPage() {
  return (
    <div className="bg-white">
      {/* ── Section 1: Hero ── */}
      <section className="overflow-clip py-[80px]">
        <div className="mx-auto flex max-w-6xl flex-col items-center gap-[32px] px-5 sm:px-8 md:px-12 lg:px-24">
          {/* Heading + subtitle */}
          <div className="flex flex-col items-center gap-[16px] text-center text-black">
            <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px]">
              About A47 Media
            </h1>
            <p className="max-w-[800px] w-full font-['Montserrat',sans-serif] text-[20px] font-medium leading-[28px]">
              We build AI-powered content engines for Middle East enterprises.
            </p>
          </div>

          {/* ── Video ── */}
          <div className="w-full max-w-4xl">
            <div className="relative w-full" style={{ paddingBottom: '56.25%' }}>
              <iframe
                src="https://www.youtube.com/embed/kne2lykKGLw"
                title="About A47 Media"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                className="absolute inset-0 h-full w-full rounded-[10px]"
              />
            </div>
          </div>

          {/* ── Section 2: Our Mission ── */}
          <div className="flex w-full max-w-6xl flex-col gap-[40px] lg:flex-row lg:items-center lg:gap-[60px] py-[32px]">
            {/* Left: text */}
            <div className="flex flex-1 flex-col gap-[24px] text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px]">
                Our Mission
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[1.6]">
                A47 Media is an AI-powered content engine and agency designed
                specifically for Middle East enterprises. We help businesses
                transform their content operations from manual workflows to
                intelligent, automated systems that scale.
              </p>
            </div>

            {/* Right: brand card */}
            <div className="flex h-[300px] w-full md:h-[400px] lg:w-[540px] lg:shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-[#FBFBFC]">
              <div className="flex items-start gap-[14px] p-[16px]">
                <Image
                  src="/marketing/about/a47-logo-large.svg"
                  alt="A47"
                  width={110}
                  height={42}
                  unoptimized
                />
                <span className="font-['Montserrat',sans-serif] text-[60px] font-semibold leading-[40px] tracking-[0.744px] text-[#0A0A1F]">
                  Media
                </span>
              </div>
            </div>
          </div>

          {/* ── Section 3: What We Do ── */}
          <div className="relative w-full px-[24px] py-[96px]">
            {/* Background layers */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <div className="absolute inset-0 bg-[#F9FAFB]" />
              <div
                className="absolute inset-0 bg-[length:24px_24px] bg-left-top opacity-10 mix-blend-multiply"
                style={{
                  backgroundImage:
                    "url('/marketing/about/grid-pattern.png')",
                }}
              />
              <div
                className="absolute inset-0"
                style={{
                  backgroundImage:
                    'linear-gradient(110deg, #F9FAFB 80.6%, rgba(249,250,251,0.4) 100%)',
                }}
              />
            </div>
            {/* Inner glow */}
            <div className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0px_0px_12px_0px_rgba(13,17,55,0.02)]" />

            {/* Content */}
            <div className="relative flex flex-col items-center gap-[24px]">
              <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px] text-black">
                What We Do
              </h2>

              <div className="flex flex-col items-center gap-[24px]">
                <p className="max-w-[774px] text-center font-['Montserrat',sans-serif] text-[18px] font-medium leading-[1.6] text-marketing-text-secondary">
                  Our platform combines four core AI agents
                  <br />
                  Corecast, Imprint, Canvas, and Resonance to automate the
                  entire content lifecycle
                </p>

                {/* 4 cards */}
                <div className="grid grid-cols-2 gap-[12px] lg:grid-cols-4">
                  {[
                    'Monitor thousands of sources and surface relevant content',
                    'Learn and maintain your brand voice and guidelines',
                    'Generate content in every format from a single input',
                    'Distribute content across all channels automatically',
                  ].map((text, i) => (
                    <div
                      key={i}
                      className="flex h-auto min-h-[116px] w-full flex-col items-center justify-center rounded-[4px] border-[1.34px] border-[#292944] bg-white p-[16px] shadow-[0px_2px_12px_0px_rgba(13,17,55,0.04)]"
                    >
                      <p className="w-full text-center font-['Montserrat',sans-serif] text-[16px] font-medium leading-[1.6] text-black">
                        {text}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* ── Section 4: Team ── */}
          <div className="flex flex-col items-center gap-[40px] md:flex-row md:items-start md:gap-[64px] py-[80px]">
            {/* Shahab */}
            <div className="flex flex-1 flex-col items-center justify-center gap-[24px]">
              <div className="relative h-48 w-48 md:h-64 md:w-64 lg:h-80 lg:w-80 overflow-hidden rounded-full shadow-[0px_1.758px_10.549px_1.758px_rgba(13,17,55,0.04)]">
                <Image
                  src="/marketing/about/shahab.png"
                  alt="Shahab"
                  fill
                  sizes="(max-width: 768px) 192px, (max-width: 1024px) 256px, 320px"
                  className="object-cover"
                />
              </div>
              <div className="flex flex-col items-center gap-[8px]">
                <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[32px] font-bold leading-[41.6px] text-[#0D1137]">
                  Shahab
                </h3>
                <p className="text-center font-['Montserrat',sans-serif] text-[18px] font-medium leading-[29.25px] text-black">
                  Co-founder
                </p>
              </div>
            </div>

            {/* Ali Rizvi */}
            <div className="flex flex-1 flex-col items-center justify-center gap-[24px]">
              <div className="relative h-48 w-48 md:h-64 md:w-64 lg:h-80 lg:w-80 overflow-hidden rounded-full shadow-[0px_1.758px_10.549px_1.758px_rgba(13,17,55,0.04)]">
                <Image
                  src="/marketing/about/ali-rizvi.png"
                  alt="Ali Rizvi"
                  width={242}
                  height={362}
                  className="absolute left-1/2 top-[7%] -translate-x-1/2"
                />
              </div>
              <div className="flex flex-col items-center gap-[8px]">
                <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[32px] font-bold leading-[41.6px] text-[#0D1137]">
                  Ali Rizvi
                </h3>
                <p className="text-center font-['Montserrat',sans-serif] text-[18px] font-medium leading-[29.25px] text-black">
                  Co-founder
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* ── Section 5: Built for the Middle East ── */}
        <div className="mx-auto flex max-w-6xl flex-col gap-[40px] px-5 sm:px-8 md:px-12 lg:flex-row lg:items-center lg:gap-[60px] lg:px-24">
          {/* Left: Image */}
          <div className="relative h-[400px] w-full md:h-[726px] lg:w-1/2 lg:shrink-0 overflow-hidden rounded-[10px] bg-[#0A0A1F]">
            <Image
              src="/marketing/about/dubai-skyline.png"
              alt="Dubai skyline"
              fill
              sizes="(max-width: 1024px) 100vw, 50vw"
              className="object-cover"
            />
          </div>

          {/* Right: Text */}
          <div className="flex flex-1 flex-col gap-[24px] text-black">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px]">
              Built for the
              <br />
              Middle East
            </h2>
            <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[1.6]">
              We understand the unique challenges of content operations in the
              Middle East from multilingual requirements to regional market
              nuances. Our platform is designed to handle the complexity of
              serving diverse audiences while maintaining brand consistency
              across markets.
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}
