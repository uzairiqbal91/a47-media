import type { Metadata } from 'next'
import Link from 'next/link'
import Image from 'next/image'

export const metadata: Metadata = { title: 'Media & Publishing' }

export default function MediaPublishingPage() {
  return (
    <div className="min-h-screen bg-marketing-bg">
      {/* ============================================
          HERO
          ============================================ */}
      <section className="bg-[#FFD5C8]">
        <div className="mx-auto flex max-w-7xl flex-col items-center gap-4 px-5 py-[80px] sm:px-8 md:px-12 lg:flex-row lg:px-24">
          {/* Left text */}
          <div className="flex w-full flex-col gap-8 lg:w-[721px] lg:shrink-0">
            <div className="inline-flex self-start rounded-[20px] bg-white px-6 py-2">
              <span className="font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 text-[#E7463C]">
                Media &amp; Publishing
              </span>
            </div>

            <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] text-black md:text-4xl lg:text-5xl xl:text-6xl">
              Your newsroom just got
              <br />
              10x faster.
            </h1>

            <p className="font-['Montserrat',sans-serif] text-[20px] font-medium leading-7 text-black">
              Corecast monitors 1,000+ sources. Canvas generates articles at
              scale. Imprint matches your house style. Resonance distributes
              across every channel. Your editorial team focuses on journalism.
              The engine handles everything else.
            </p>

            <div>
              <Link
                href="/contact"
                className="inline-flex w-full items-center justify-center rounded-[8px] border border-marketing-navy bg-marketing-surface-light px-8 py-3 font-['Montserrat',sans-serif] text-[18px] font-bold leading-7 tracking-[0.24px] text-marketing-navy shadow-[0px_10px_15px_-3px_rgba(175,176,188,0.2),0px_4px_6px_-4px_rgba(175,176,188,0.2)] transition-opacity hover:opacity-90 sm:w-auto md:px-12 lg:px-16"
              >
                Get a Publishing Audit
              </Link>
            </div>
          </div>

          {/* Right hero composition */}
          <div className="relative h-[300px] w-full md:h-[412px] lg:w-[621px] lg:shrink-0">
            <div className="absolute left-[88px] top-0 h-[371px] w-[435px] hidden md:block">
              <Image
                src="/marketing/solutions/media-publishing/hero-main.png"
                alt="News publishing illustration"
                width={321}
                height={329}
                priority
                className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 translate-x-[5px] translate-y-[21px]"
                style={{ transform: 'translate(calc(-50% + 5px), calc(-50% + 21px))' }}
              />
              <Image
                src="/marketing/solutions/media-publishing/hero-top-left.png"
                alt=""
                width={161}
                height={155}
                className="absolute left-0 top-0"
              />
              <Image
                src="/marketing/solutions/media-publishing/hero-bottom-right.png"
                alt=""
                width={137}
                height={89}
                className="absolute left-[298px] top-[264px]"
              />
            </div>
            {/* Mobile: show only the main hero image in flow */}
            <div className="flex h-full items-center justify-center md:hidden">
              <Image
                src="/marketing/solutions/media-publishing/hero-main.png"
                alt="News publishing illustration"
                width={321}
                height={329}
                priority
              />
            </div>
            <Image
              src="/marketing/solutions/media-publishing/hero-rectangle.png"
              alt=""
              width={208}
              height={208}
              className="absolute left-[46px] top-[264px] mix-blend-color-burn hidden md:block"
            />
          </div>
        </div>

        {/* Problem statement section with grid */}
        <div className="relative h-auto overflow-hidden bg-[#FFEEED] py-12 md:py-16 lg:py-20">
          {/* Grid pattern */}
          <div
            className="absolute inset-0 opacity-10"
            style={{
              backgroundImage: 'linear-gradient(to right, #12122E 1px, transparent 1px), linear-gradient(to bottom, #12122E 1px, transparent 1px)',
              backgroundSize: '24px 24px',
            }}
          />

          {/* White card */}
          <div className="relative flex items-center justify-center px-5 sm:px-8 md:px-12">
            <div className="flex items-center justify-center rounded-[10px] bg-white py-8 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
              <div className="flex flex-col gap-6 items-center px-6 sm:px-8">
                <h2 className="w-full max-w-4xl text-center font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] text-black md:text-4xl lg:text-5xl xl:text-6xl">
                  The math doesn&apos;t work anymore.
                </h2>
                <p className="w-full max-w-3xl text-center font-['Montserrat',sans-serif] text-[17px] font-normal leading-[27.6px] text-[#4A5565]">
                  Newsroom costs keep climbing while audiences demand more
                  content, more formats, more platforms, faster. You&apos;re paying
                  for monitoring tools, production teams, video editors, social
                  media managers, and distribution platforms. All separately.
                  Meanwhile, AI-native competitors are publishing faster with
                  smaller teams.
                </p>
              </div>
            </div>
          </div>

          {/* Bottom fade */}
          <div className="absolute bottom-0 left-1/2 h-[168px] w-full -translate-x-1/2 bg-gradient-to-b from-transparent from-50% to-marketing-bg" />
        </div>
      </section>

      {/* ============================================
          FEATURE SECTIONS
          ============================================ */}
      <section className="bg-marketing-bg py-24">
        <div className="mx-auto flex max-w-6xl flex-col gap-32 px-6">
          {/* Corecast: text left, image right */}
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
                Corecast:
                <br />
                Source monitoring &amp; verification
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                1,000+ sources monitored in real time. Full analysis, relevance
                filtering, verification. Your team starts every morning with the
                stories that matter.
              </p>
            </div>
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#FFEEED] pb-4 md:h-80 lg:h-[400px]">
              <Image
                src="/marketing/solutions/media-publishing/corecast.png"
                alt="Corecast source monitoring"
                width={291}
                height={291}
              />
            </div>
          </div>

          {/* Canvas Articles: image left, text right */}
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#FFEEED] pb-4 md:h-80 lg:h-[400px]">
              <Image
                src="/marketing/solutions/media-publishing/canvas-articles.png"
                alt="Canvas article generation"
                width={300}
                height={300}
              />
            </div>
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
                Canvas: Article generation at scale
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                One source becomes a finished article in your house style. Need
                50 a day? Canvas generates them. Your editors review, refine,
                publish.
              </p>
            </div>
          </div>

          {/* Canvas Video: text left, image right */}
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
                Canvas: Video and podcast from articles
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                One piece of content, published everywhere: website, social,
                newsletter, app. Correctly formatted for each. One click.
              </p>
            </div>
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#FFEEED] pb-4 md:h-80 lg:h-[400px]">
              <Image
                src="/marketing/solutions/media-publishing/canvas-video.png"
                alt="Canvas video and podcast"
                width={300}
                height={300}
              />
            </div>
          </div>

          {/* Resonance: image left, text right */}
          <div className="flex flex-col items-center justify-center gap-8 py-8 lg:flex-row lg:gap-16">
            <div className="flex flex-1 h-64 items-center justify-center overflow-hidden rounded-[10px] bg-[#FFEEED] pb-4 md:h-80 lg:h-[400px]">
              <Image
                src="/marketing/solutions/media-publishing/resonance.png"
                alt="Resonance multi-platform distribution"
                width={300}
                height={300}
              />
            </div>
            <div className="flex flex-1 flex-col gap-6 text-black">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl font-bold leading-tight tracking-[-1.77px] md:text-4xl lg:text-5xl xl:text-6xl">
                Resonance: Multi-platform distribution
              </h2>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                One piece of content, published everywhere. Website, social,
                newsletter, app. Correctly formatted for each. One click.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================
          STATS ROW
          ============================================ */}
      <section className="bg-[#FFEEED] px-5 py-[120px] sm:px-8 md:px-12 lg:px-24">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 md:flex-row">
          <div className="flex flex-1 flex-col overflow-hidden rounded-[10px] bg-white py-6 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="flex flex-col gap-6 px-4">
              <h3 className="font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-marketing-navy">
                50 articles a day with a team of 3
              </h3>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-5 tracking-[0.2px] text-marketing-text-secondary">
                12 editors replaced by Corecast + Canvas + Resonance. Output up
                5x. Headcount down 75%.
              </p>
            </div>
          </div>

          <div className="flex flex-1 flex-col overflow-hidden rounded-[10px] bg-white py-6 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="flex flex-col gap-6 px-4">
              <h3 className="font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-marketing-navy">
                Daily video without a video team
              </h3>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-5 tracking-[0.2px] text-marketing-text-secondary">
                Canvas generates branded video from articles. Zero to 10+
                videos per day.
              </p>
            </div>
          </div>

          <div className="flex flex-1 flex-col overflow-hidden rounded-[10px] bg-white py-6 shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="flex flex-col gap-6 px-4">
              <h3 className="font-['Montserrat',sans-serif] text-[20px] font-bold leading-5 tracking-[0.25px] text-marketing-navy">
                Every platform simultaneously
              </h3>
              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-5 tracking-[0.2px] text-marketing-text-secondary">
                Breaking news on website, social, newsletter, and app. All at
                once via Resonance.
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
          <div className="absolute inset-0 bg-[#FFBFC6]" />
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
                  See how Resonance
                  <br />
                  distributes your content.
                </h2>
              </div>
              <div className="w-full bg-white px-[22px] py-[9px]">
                <p className="text-center font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
                  Share your website or a writing sample. We&apos;ll show you
                  what A47 produces in your tone.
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
