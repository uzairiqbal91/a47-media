import Image from 'next/image'
import Link from 'next/link'
import { FeatureCarousel } from '@/components/marketing/FeatureCarousel'
import { OneInputDesktop } from '@/components/marketing/OneInputDesktop'
import { ParallaxWrapper } from '@/components/marketing/ParallaxWrapper'

/* eslint-disable @next/next/no-img-element */

export default function HomePage() {
  return (
    <ParallaxWrapper>
      {/* =========================================================
          SECTION 1: Hero
          ========================================================= */}
      <section aria-labelledby="hero-heading" className="relative bg-marketing-surface overflow-hidden">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: 'radial-gradient(ellipse at 50% 64%, rgba(255,255,255,1) 0%, rgba(192,195,216,1) 100%)',
            opacity: 0.2,
          }}
        />

        <div className="relative mx-auto w-full max-w-screen-2xl pt-[60px] lg:pt-[80px] px-5 sm:px-8 md:px-12 lg:px-24">
          <div className="mx-auto flex w-full max-w-[721px] flex-col items-center text-center">
            <h1 id="hero-heading" className="w-full font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.3248px] lg:tracking-[-1.7664px] text-black">
              The <span className="text-marketing-red">AI engine</span> behind smarter enterprises.
            </h1>
            <p className="mt-[32px] w-full max-w-[745px] font-['Montserrat',sans-serif] text-[18px] lg:text-[20px] font-medium leading-[25px] lg:leading-[28px] text-black text-center">
              One platform that monitors, creates, and distributes enterprise content.
              <br />
              So your team doesn&apos;t have to.
            </p>
            <div className="mt-[32px]">
              <Link
                href="/contact"
                className="inline-flex w-full sm:w-auto px-8 md:px-12 lg:px-16 items-center justify-center rounded-[8px] bg-marketing-red py-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-marketing-red font-['Montserrat',sans-serif] text-[16px] lg:text-[18px] font-bold leading-[28px] tracking-[0.2102px] lg:tracking-[0.2365px] text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-all duration-300 hover:shadow-[0px_14px_20px_0px_rgba(255,60,81,0.3),0px_6px_8px_0px_rgba(255,60,81,0.3)] hover:brightness-110"
              >
                Get a Demo
              </Link>
            </div>
          </div>

          {/* Hero illustration - all viewports show decorative elements around the man */}
          <div className="relative mx-auto mt-[16px] lg:mt-[40px] h-[300px] md:h-[380px] lg:h-[469px] w-full max-w-[500px] lg:max-w-[1026px] overflow-hidden" data-parallax="0.03">
            {/* Layer 1: Arrow flow vector */}
            <img
              src="/marketing/illustrations/arrow-flow.svg"
              alt="" aria-hidden="true"
              className="absolute top-[20px] right-[-40px] h-[100px] w-[150px] md:h-[150px] md:w-[220px] lg:top-[37px] lg:right-auto lg:left-[619px] lg:h-[202px] lg:w-[304px]"
            />
            {/* Layer 2: Curved arrow group */}
            <div className="absolute top-[80px] left-[-30px] h-[140px] w-[400px] overflow-hidden md:h-[200px] md:w-[550px] lg:top-[138px] lg:left-[227px] lg:h-[271px] lg:w-[799px]">
              <img src="/marketing/illustrations/arrow-group.svg" alt="" aria-hidden="true" className="h-full w-full" />
            </div>
            {/* Layer 3: AI icon */}
            <img
              src="/marketing/illustrations/ai-icon.svg"
              alt="" aria-hidden="true"
              className="absolute top-[5px] right-[10px] h-[80px] w-[80px] md:h-[120px] md:w-[120px] lg:top-[11px] lg:right-auto lg:left-[704px] lg:h-[188px] lg:w-[188px]"
            />
            {/* Layer 4: UI UX design mockup */}
            <Image
              src="/marketing/photos/hero-ui-design.png"
              alt="" aria-hidden="true"
              width={455} height={455}
              className="absolute top-[10px] left-[-60px] h-[200px] w-[200px] object-cover md:left-[-40px] md:h-[280px] md:w-[280px] lg:top-[14px] lg:left-0 lg:h-[455px] lg:w-[455px]"
            />
            {/* Layer 5: Main hero photo - centered, fully visible */}
            <div className="absolute inset-0 z-10 lg:top-[-30px] lg:left-[200px] lg:h-[499px] lg:w-[704px]">
              <Image
                src="/marketing/photos/hero-main.png"
                alt="A47 platform dashboard preview"
                width={839} height={499}
                className="absolute top-0 left-1/2 -translate-x-1/2 lg:left-[-9.55%] lg:translate-x-0 h-full w-auto max-w-none object-contain object-bottom"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 2: Brands That Trust Us
          ========================================================= */}
      <section aria-labelledby="brands-heading" className="py-[30px] lg:mt-[90px] lg:py-[16px]">
        <div className="mx-auto max-w-screen-2xl">
          <h2 id="brands-heading" className="text-center font-['Saira_Semi_Condensed',sans-serif] text-[32px] lg:text-[40px] font-bold leading-[32px] lg:leading-[67px] tracking-[-0.8832px] lg:tracking-[-1.104px] text-black">
            Brands that trust us
          </h2>

          {/* Mobile: scrolling marquee strip | Desktop: static positioned logos */}
          <div className="mt-[16px] overflow-hidden opacity-60 lg:opacity-100">
            {/* Mobile marquee */}
            <div className="flex gap-[32px] lg:hidden motion-safe:animate-[ticker_20s_linear_infinite]">
              {[...Array(3)].map((_, setIdx) => (
                <div key={setIdx} className="flex shrink-0 gap-[32px] items-center">
                  <div className="h-[62px] w-[150px] shrink-0"><img src="/marketing/logos/daman-markets.svg" alt="Daman Markets" className="h-full w-full object-contain" /></div>
                  <div className="h-[62px] w-[150px] shrink-0"><img src="/marketing/logos/myco.svg" alt="Myco" className="h-full w-full object-contain" /></div>
                  <div className="h-[62px] w-[150px] shrink-0"><img src="/marketing/logos/mena-fintech.svg" alt="MENA Fintech Association" className="h-full w-full object-contain" /></div>
                </div>
              ))}
            </div>
            {/* Desktop: static positioned */}
            <div className="relative mx-auto hidden h-[82px] w-[767px] lg:block">
              <div className="absolute top-[9px] left-0 h-[59px] w-[207px]">
                <img src="/marketing/logos/daman-markets.svg" alt="Daman Markets" className="h-full w-full" />
              </div>
              <div className="absolute top-[24px] left-[304px] h-[57px] w-[139px]">
                <img src="/marketing/logos/myco.svg" alt="Myco" className="h-full w-full" />
              </div>
              <div className="absolute top-0 left-[542px] h-[76px] w-[225px]">
                <img src="/marketing/logos/mena-fintech.svg" alt="MENA Fintech Association" className="h-full w-full" />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 3: Problem Statement Card
          ========================================================= */}
      <section aria-label="Problem statement" className="px-4 lg:mt-[90px] lg:px-6">
        {/* Mobile: stacked card layout | Desktop: absolute positioned composition */}
        {/* Mobile version */}
        <div className="mx-auto w-full max-w-sm px-2 lg:hidden">
          <div className="relative overflow-hidden rounded-[10px] bg-white shadow-[0px_15px_25px_0px_rgba(0,0,0,0.07)]">
            <div className="px-6 pt-[38px]">
              <div className="flex flex-col gap-[24px]">
                <div className="flex flex-col gap-[10px]">
                  <p className="font-['Montserrat',sans-serif] text-[18px] font-bold leading-[23px] tracking-[-0.4968px] text-black text-center">
                    Enterprise content demands are growing. Your team isn&apos;t.
                  </p>
                  <div className="h-[3px] w-full rounded-[12px] bg-marketing-surface" />
                </div>
                <div className="flex flex-col tracking-[-1.7664px] text-center">
                  <span className="font-['Saira_Semi_Condensed',sans-serif] text-[35px] font-normal leading-[51px] text-[rgba(255,60,81,0.5)]">More channels.</span>
                  <span className="font-['Saira_Semi_Condensed',sans-serif] text-[43px] font-medium leading-[43px] text-[rgba(255,60,81,0.6)]">More formats.</span>
                  <span className="font-['Saira_Semi_Condensed',sans-serif] text-[47px] font-semibold leading-[45px] text-[rgba(255,60,81,0.7)]">More markets.</span>
                  <span className="font-['Saira_Semi_Condensed',sans-serif] text-[43px] font-bold leading-[44px] text-[rgba(255,60,81,0.8)]">Same headcount.</span>
                  <span className="font-['Saira_Semi_Condensed',sans-serif] text-[42px] font-extrabold leading-[48px] text-marketing-text-secondary">A47 closes the gap.</span>
                </div>
              </div>
            </div>
            {/* Platform preview composition — mobile: replicates desktop right-side composition */}
            <div className="relative mx-auto mt-2 h-[360px] w-[340px] rounded-b-[10px]">
              {/* Green circle — large, slightly left of center */}
              <div className="absolute left-[10px] top-[-10px] h-[320px] w-[320px]">
                <img src="/marketing/illustrations/circle-bg.svg" alt="" className="h-full w-full" aria-hidden="true" />
              </div>
              {/* Purple ellipse — overlapping bottom of green circle, woman sits on it */}
              <div
                className="absolute bottom-[20px] left-1/2 h-[70px] w-[260px] -translate-x-1/2 rounded-[50%]"
                style={{ background: 'linear-gradient(180deg, #8B7BC6 0%, #6B5CA5 100%)' }}
              />
              {/* Stats chart frame — upper-right, overlapping circle edge */}
              <div className="absolute right-0 top-[30px] h-[100px] w-[120px]">
                <img src="/marketing/illustrations/frame-stats-2.svg" alt="" className="h-full w-full" aria-hidden="true" />
              </div>
              {/* Woman with laptop — large, fills the circle, knees over purple ellipse */}
              <img
                src="/marketing/photos/platform-preview.png"
                alt="A47 platform preview"
                className="absolute bottom-[10px] left-[20px] h-[370px] w-auto object-contain"
              />
            </div>
          </div>
        </div>

        {/* Desktop version */}
        <div className="relative mx-auto hidden h-[557px] max-w-7xl overflow-hidden rounded-[10px] shadow-[0px_20px_30px_0px_rgba(0,0,0,0.05)] lg:block">
          <div className="absolute top-[39px] left-1/2 h-[518px] w-[1370px] -translate-x-1/2 rounded-[10px] bg-white" />
          <div className="absolute top-0 left-[664px] h-[492px] w-[492px]">
            <img src="/marketing/illustrations/circle-bg.svg" alt="" className="h-full w-full" aria-hidden="true" />
          </div>
          <div className="absolute top-[414px] left-[645px] h-[143px] w-[725px]">
            <img src="/marketing/illustrations/frame-stats-1.svg" alt="" className="h-full w-full" aria-hidden="true" />
          </div>
          <div className="absolute top-0 left-[662px] h-[557px] w-[708px] overflow-hidden">
            <img
              src="/marketing/photos/platform-preview.png"
              alt="A47 platform preview"
              className="absolute max-w-none"
              style={{ width: '233.24%', height: '166.77%', left: '-91.39%', top: '-5.83%' }}
            />
          </div>
          <div className="absolute top-[97px] left-[1047px] h-[204px] w-[246px]">
            <img src="/marketing/illustrations/frame-stats-2.svg" alt="" className="h-full w-full" aria-hidden="true" />
          </div>
          <div className="absolute top-[calc(50%+10px)] left-[56px] -translate-y-1/2">
            <div className="w-full max-w-xl">
              <p className="font-['Montserrat',sans-serif] text-[18px] font-bold leading-[31px] tracking-[-0.4968px] text-black">
                Enterprise content demands are growing. Your team isn&apos;t.
              </p>
              <div className="mt-[10px] h-[3px] w-full max-w-lg rounded-[12px] bg-marketing-surface" />
            </div>
            <div className="mt-[24px] flex w-full max-w-lg flex-col tracking-[-1.7664px]">
              <span className="font-['Saira_Semi_Condensed',sans-serif] text-[44px] font-normal leading-[51px] text-[rgba(255,60,81,0.5)]">More channels.</span>
              <span className="font-['Saira_Semi_Condensed',sans-serif] text-[52px] font-medium leading-[51px] text-[rgba(255,60,81,0.6)]">More formats.</span>
              <span className="font-['Saira_Semi_Condensed',sans-serif] text-[57px] font-semibold leading-[53px] text-[rgba(255,60,81,0.7)]">More markets.</span>
              <span className="font-['Saira_Semi_Condensed',sans-serif] text-[54px] font-bold leading-[51px] text-[rgba(255,60,81,0.8)]">Same headcount.</span>
              <span className="font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-extrabold leading-[63px] text-marketing-text-secondary">A47 closes the gap.</span>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 4: The A47 Platform
          ========================================================= */}
      <section aria-labelledby="platform-heading" className="pt-[30px] pb-[40px] lg:mt-[90px] lg:py-0">
        <div className="mx-auto max-w-7xl px-5 sm:px-8 md:px-12 lg:px-24">
          <div className="mx-auto flex max-w-[839px] flex-col items-center gap-[24px] text-center">
            <span className="inline-flex items-center justify-center rounded-[20px] bg-marketing-surface px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[18px] font-bold leading-[28px] text-black">The A47 Platform</span>
            <h2 id="platform-heading" className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.3248px] lg:tracking-[-1.7664px] text-black">The content operations platform built for enterprises</h2>
            <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[22px] lg:leading-[23px] text-black">
              A47 connects source monitoring, content generation, brand intelligence, and multi-channel distribution into a single automated system. Corecast monitors. Canvas generates. Imprint matches your voice. Resonance publishes. Operators automate. One platform replaces five vendors.
            </p>
          </div>
          <div className="mt-[60px] grid grid-cols-1 md:grid-cols-2 gap-6">
            <Link href="/platform/content-video" className="group w-full overflow-hidden rounded-[10px] bg-[#F4EDFF] pb-[16px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)] transition-all duration-300 hover:shadow-[0px_30px_40px_0px_rgba(0,0,0,0.1)] hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
              <div className="relative h-[220px] w-full overflow-hidden">
                <Image src="/marketing/illustrations/corecast-canvas-card.png" alt="Corecast & Canvas" fill className="object-contain" sizes="(max-width: 1024px) 370px, 441px" />
              </div>
              <div className="px-[16px] pt-[16px]">
                <div className="flex items-center gap-[5px]">
                  <p className="font-['Montserrat',sans-serif] text-[20px] font-bold leading-[20px] tracking-[0.248px] text-marketing-navy">Corecast &amp; Canvas</p>
                  <img src="/marketing/icons/right-chevron.svg" alt="" className="h-[24px] w-[24px] transition-transform duration-300 group-hover:translate-x-1" aria-hidden="true" />
                </div>
                <p className="mt-[7px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[20px] tracking-[0.1984px] text-marketing-text-secondary">Intelligence and generation</p>
              </div>
            </Link>
            <Link href="/platform/social-branding" className="group w-full overflow-hidden rounded-[10px] bg-[#FFEEED] pb-[16px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)] transition-all duration-300 hover:shadow-[0px_30px_40px_0px_rgba(0,0,0,0.1)] hover:-translate-y-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
              <div className="relative h-[220px] w-full overflow-hidden">
                <Image src="/marketing/illustrations/imprint-resonance-card.png" alt="Imprint & Resonance" fill className="object-contain" sizes="(max-width: 1024px) 370px, 441px" />
              </div>
              <div className="px-[16px] pt-[16px]">
                <div className="flex items-center gap-[5px]">
                  <p className="font-['Montserrat',sans-serif] text-[20px] font-bold leading-[20px] tracking-[0.248px] text-marketing-navy">Imprint &amp; Resonance</p>
                  <img src="/marketing/icons/right-chevron.svg" alt="" className="h-[24px] w-[24px] transition-transform duration-300 group-hover:translate-x-1" aria-hidden="true" />
                </div>
                <p className="mt-[7px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[20px] tracking-[0.1984px] text-marketing-text-secondary">Brand and distribution</p>
              </div>
            </Link>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 5: Pink CTA
          ========================================================= */}
      <section aria-labelledby="cta-pink-heading" className="w-full overflow-hidden bg-[#FFEEED] px-5 py-[40px] sm:px-8 md:px-12 lg:mt-[90px] lg:px-24 lg:py-[80px]">
        <div className="mx-auto max-w-7xl">
          <div className="mx-auto max-w-[839px]">
            <h2 id="cta-pink-heading" className="text-center font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.3248px] lg:tracking-[-1.7664px] text-black">
              Everything your content operation needs.{' '}
              <span className="text-marketing-red">One platform.</span>
            </h2>
          </div>

          {/* Mobile: swipeable carousel */}
          <div className="mt-[32px] lg:hidden">
            <FeatureCarousel />
          </div>

          {/* Desktop: simple CTA */}
          <div className="mt-[58px] hidden justify-center lg:flex">
            <Link href="/contact" className="inline-flex w-full sm:w-auto px-8 md:px-12 lg:px-16 items-center justify-center rounded-[8px] bg-marketing-red py-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-marketing-red font-['Montserrat',sans-serif] text-[18px] font-bold leading-[28px] tracking-[0.2365px] text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-all duration-300 hover:shadow-[0px_14px_20px_0px_rgba(255,60,81,0.3),0px_6px_8px_0px_rgba(255,60,81,0.3)] hover:brightness-110">
              Want to know more?
            </Link>
          </div>

          {/* Mobile: Let's Talk button */}
          <div className="mt-[32px] flex justify-center lg:hidden">
            <Link href="/contact" className="inline-flex w-full sm:w-auto px-8 md:px-12 lg:px-16 items-center justify-center rounded-[8px] bg-marketing-red py-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-marketing-red font-['Montserrat',sans-serif] text-[18px] font-bold leading-[22px] tracking-[0.2365px] text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)]">
              Let&apos;s Talk.
            </Link>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 6: One Input. Everything Else.
          Exact Figma positions: 1571x768 section, all absolute
          ========================================================= */}
      <section aria-labelledby="one-input-heading" className="relative overflow-hidden">
        {/* ===== MOBILE VERSION ===== */}
        <div className="flex flex-col items-center gap-[21px] pt-[30px] lg:hidden">
          <div className="flex flex-col gap-[24px] items-center text-center text-black w-full max-w-sm mx-auto px-4">
            <h2 id="one-input-heading" className="w-full font-['Saira_Semi_Condensed',sans-serif] text-[48px] font-bold leading-[48px] tracking-[-1.3248px]">
              One input.<br />Everything else.
            </h2>
            <p className="w-full font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
              Give A47 a single source. Corecast processes it. Canvas generates every format. Imprint matches your voice. Resonance publishes everywhere.
            </p>
          </div>

          {/* Mobile radial diagram - scaled from Figma mobile layout */}
          <div className="relative w-full max-w-sm mx-auto h-[700px]">
            {/* Top row: Video + Articles + Podcast */}
            <div className="absolute top-0 left-0 flex flex-col items-center gap-[11px] w-[132px]">
              <span className="font-['Montserrat',sans-serif] text-[16px] font-bold text-black text-center">Video</span>
              <div className="flex h-[82px] w-[82px] items-center justify-center rounded-full bg-white border border-white shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
                <img src="/marketing/icons/play.svg" alt="" className="h-[42px] w-[42px]" aria-hidden="true" />
              </div>
            </div>
            <div className="absolute top-[55px] left-[112px] flex flex-col items-center gap-[11px] w-[132px]">
              <span className="font-['Montserrat',sans-serif] text-[16px] font-bold text-black text-center">Articles</span>
              <div className="flex h-[108px] w-[108px] items-center justify-center rounded-full bg-white border border-white shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
                <img src="/marketing/icons/article.svg" alt="" className="h-[64px] w-[64px]" aria-hidden="true" />
              </div>
            </div>
            <div className="absolute top-0 left-[236px] flex flex-col items-center gap-[11px] w-[132px]">
              <span className="font-['Montserrat',sans-serif] text-[16px] font-bold text-black text-center">Podcast</span>
              <div className="flex h-[94px] w-[94px] items-center justify-center rounded-full bg-white border border-white shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
                <img src="/marketing/icons/podcast.svg" alt="" className="h-[56px] w-[56px]" aria-hidden="true" />
              </div>
            </div>

            {/* Center card - URL input mockup */}
            <div className="absolute top-[225px] left-[9px] w-[351px]">
              <div className="bg-white rounded-[10px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)] py-[18px] px-[18px]">
                <div className="bg-marketing-surface-light rounded-[9px] py-[10px] px-[10px]">
                  <div className="bg-white rounded-[9px] h-[32px] flex items-center px-3 gap-2">
                    <img src="/marketing/illustrations/ellipse-search.svg" alt="" className="h-[18px] w-[18px]" aria-hidden="true" />
                    <span className="font-['Montserrat',sans-serif] text-[15px] font-medium tracking-[-0.414px] text-marketing-text-tertiary">https://news-source.com/article</span>
                  </div>
                </div>
                <div className="mt-[12px] space-y-[8px]">
                  <div className="h-[12px] w-full rounded-[9px] bg-marketing-surface-light" />
                  <div className="h-[12px] w-full rounded-[9px] bg-marketing-surface-light" />
                  <div className="h-[12px] w-full rounded-[9px] bg-marketing-surface-light" />
                  <div className="h-[12px] w-[65%] rounded-[9px] bg-marketing-surface-light" />
                </div>
              </div>
            </div>

            {/* Bottom row: Short Post, Long Post, Newsletter, Carousel */}
            <div className="absolute top-[432px] left-[2px] flex flex-col items-center gap-[11px] w-[100px]">
              <div className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-white border border-white shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
                <img src="/marketing/icons/short-post.svg" alt="" className="h-[30px] w-[30px]" aria-hidden="true" />
              </div>
              <span className="font-['Montserrat',sans-serif] text-[16px] font-bold text-black text-center">Short Post</span>
            </div>
            <div className="absolute top-[420px] left-[114px] flex flex-col items-center gap-[11px] w-[100px]">
              <div className="flex h-[68px] w-[68px] items-center justify-center rounded-full bg-white border border-white shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
                <img src="/marketing/icons/text-file.svg" alt="" className="h-[32px] w-[32px]" aria-hidden="true" />
              </div>
              <span className="font-['Montserrat',sans-serif] text-[16px] font-bold text-black text-center">Long Post</span>
            </div>
            <div className="absolute top-[541px] left-[72px] flex flex-col items-center gap-[11px] w-[132px]">
              <div className="flex h-[82px] w-[82px] items-center justify-center rounded-full bg-white border border-white shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
                <img src="/marketing/icons/newsletter.svg" alt="" className="h-[44px] w-[44px]" aria-hidden="true" />
              </div>
              <span className="font-['Montserrat',sans-serif] text-[16px] font-bold text-black text-center">Newsletter</span>
            </div>
            <div className="absolute top-[517px] left-[261px] flex flex-col items-center gap-[11px] w-[102px]">
              <div className="flex h-[74px] w-[74px] items-center justify-center rounded-full bg-white border border-white shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
                <img src="/marketing/icons/carousel.svg" alt="" className="h-[46px] w-[46px]" aria-hidden="true" />
              </div>
              <span className="font-['Montserrat',sans-serif] text-[16px] font-bold text-black text-center">Carousel</span>
            </div>
          </div>

          {/* Yellow banner */}
          <div className="bg-[#FFF6AA] w-full max-w-sm mx-auto flex items-center justify-center h-[45px]">
            <span className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold leading-[24px] tracking-[-0.6624px] text-black text-center">
              10x the output. A fraction of the team.
            </span>
          </div>
        </div>

        {/* ===== DESKTOP VERSION ===== */}
        <OneInputDesktop>
        {/* Heading */}
        <div className="absolute top-[26px] left-[366px] flex w-[839px] flex-col items-center gap-[24px] text-center text-black">
          <h2 className="w-full font-['Saira_Semi_Condensed',sans-serif] text-[64px] font-bold leading-[67px] tracking-[-1.7664px]">One input. Everything else.</h2>
          <p className="w-full font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
            Give A47 a single source. Corecast processes it. Canvas generates every format. Imprint matches your voice. Resonance publishes everywhere.
          </p>
        </div>

        {/* Center card */}
        <div className="absolute top-[228px] left-[507px] h-[297px] w-[557px] rounded-[10px] bg-white shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]" />
        <div className="absolute top-[256px] left-[536px] h-[84px] w-[500px] rounded-[9px] bg-marketing-surface-light" />
        <div className="absolute top-[273px] left-[599px] h-[50px] w-[419px] rounded-[9px] bg-white" />
        <div className="absolute top-[283px] left-[554px] h-[29px] w-[29px]">
          <img src="/marketing/illustrations/ellipse-search.svg" alt="" className="h-full w-full" aria-hidden="true" />
        </div>
        <div className="absolute top-[298px] left-[740px] -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-['Montserrat',sans-serif] text-[16px] font-medium tracking-[-0.4416px] text-marketing-text-tertiary">
          https://news-source.com/article
        </div>
        <div className="absolute top-[358px] left-[536px] h-[19px] w-[500px] rounded-[9px] bg-marketing-surface-light" />
        <div className="absolute top-[395px] left-[536px] h-[19px] w-[500px] rounded-[9px] bg-marketing-surface-light" />
        <div className="absolute top-[432px] left-[536px] h-[19px] w-[500px] rounded-[9px] bg-marketing-surface-light" />
        <div className="absolute top-[469px] left-[536px] h-[19px] w-[323px] rounded-[9px] bg-marketing-surface-light" />

        {/* === LEFT BUBBLES === */}
        {/* Video: circle at 282,186 size 132 */}
        <div className="absolute top-[186px] left-[282px] flex h-[132px] w-[132px] items-center justify-center rounded-full bg-white shadow-[0px_4px_16px_0px_rgba(0,0,0,0.06)]">
          <img src="/marketing/icons/play.svg" alt="" className="h-[56px] w-[56px]" aria-hidden="true" />
        </div>
        <div className="absolute top-[329px] left-[316px] font-['Montserrat',sans-serif] text-[20px] font-bold leading-[17px] text-black">Video</div>

        {/* Articles: circle at 100,366 size 183 */}
        <div className="absolute top-[366px] left-[100px] flex h-[183px] w-[183px] items-center justify-center rounded-full bg-white shadow-[0px_4px_16px_0px_rgba(0,0,0,0.06)]">
          <img src="/marketing/icons/article.svg" alt="" className="h-[80px] w-[80px]" aria-hidden="true" />
        </div>
        <div className="absolute top-[560px] left-[152px] font-['Montserrat',sans-serif] text-[20px] font-bold leading-[17px] text-black">Articles</div>

        {/* Podcast: circle at 286,559 size 115 */}
        <div className="absolute top-[559px] left-[286px] flex h-[115px] w-[115px] items-center justify-center rounded-full bg-white shadow-[0px_4px_16px_0px_rgba(0,0,0,0.06)]">
          <img src="/marketing/icons/podcast.svg" alt="" className="h-[48px] w-[48px]" aria-hidden="true" />
        </div>
        <div className="absolute top-[692px] left-[301px] font-['Montserrat',sans-serif] text-[20px] font-bold leading-[17px] text-black">Podcast</div>

        {/* === RIGHT BUBBLES === */}
        {/* Short Post: circle at 1331,156 size 129 */}
        <div className="absolute top-[156px] left-[1331px] flex h-[129px] w-[129px] items-center justify-center rounded-full bg-white shadow-[0px_4px_16px_0px_rgba(0,0,0,0.06)]">
          <img src="/marketing/icons/short-post.svg" alt="" className="h-[52px] w-[52px]" aria-hidden="true" />
        </div>
        <div className="absolute top-[300px] left-[1341px] font-['Montserrat',sans-serif] text-[20px] font-bold leading-[17px] text-black">Short Post</div>

        {/* Carousel: circle at 1198,327 size 123 */}
        <div className="absolute top-[327px] left-[1198px] flex h-[123px] w-[123px] items-center justify-center rounded-full bg-white shadow-[0px_4px_16px_0px_rgba(0,0,0,0.06)]">
          <img src="/marketing/icons/carousel.svg" alt="" className="h-[64px] w-[64px]" aria-hidden="true" />
        </div>
        <div className="absolute top-[458px] left-[1214px] font-['Montserrat',sans-serif] text-[20px] font-bold leading-[17px] text-black">Carousel</div>

        {/* Long Post: circle at 1341,538 size 91 */}
        <div className="absolute top-[538px] left-[1341px] flex h-[91px] w-[91px] items-center justify-center rounded-full bg-white shadow-[0px_4px_16px_0px_rgba(0,0,0,0.06)]">
          <img src="/marketing/icons/text-file.svg" alt="" className="h-[40px] w-[40px]" aria-hidden="true" />
        </div>
        <div className="absolute top-[641px] left-[1333px] font-['Montserrat',sans-serif] text-[20px] font-bold leading-[17px] text-black">Long Post</div>

        {/* Newsletter: circle at 1154,589 size 115 */}
        <div className="absolute top-[589px] left-[1154px] flex h-[115px] w-[115px] items-center justify-center rounded-full bg-white shadow-[0px_4px_16px_0px_rgba(0,0,0,0.06)]">
          <img src="/marketing/icons/newsletter.svg" alt="" className="h-[48px] w-[48px]" aria-hidden="true" />
        </div>
        <div className="absolute top-[721px] left-[1161px] font-['Montserrat',sans-serif] text-[20px] font-bold leading-[17px] text-black">Newsletter</div>

        {/* CONNECTING LINES - exact Figma positions using SVG */}
        <svg className="pointer-events-none absolute inset-0 w-full h-full" viewBox="0 0 1571 768" fill="none" aria-hidden="true">
          {/* Left lines */}
          <line x1="507" y1="306" x2="414" y2="252" stroke="#DADBE5" strokeWidth="1.5" />
          <line x1="507" y1="412" x2="283" y2="458" stroke="#DADBE5" strokeWidth="1.5" />
          <line x1="507" y1="528" x2="344" y2="617" stroke="#DADBE5" strokeWidth="1.5" />
          {/* Right lines */}
          <line x1="1064" y1="266" x2="1331" y2="221" stroke="#DADBE5" strokeWidth="1.5" />
          <line x1="1064" y1="395" x2="1198" y2="389" stroke="#DADBE5" strokeWidth="1.5" />
          <line x1="1064" y1="505" x2="1341" y2="584" stroke="#DADBE5" strokeWidth="1.5" />
          <line x1="1064" y1="546" x2="1154" y2="647" stroke="#DADBE5" strokeWidth="1.5" />
        </svg>

        {/* Yellow highlight bar */}
        <div className="absolute top-[626px] left-1/2 -translate-x-1/2 bg-[#FFF6AA] px-[19px] whitespace-nowrap">
          <span className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold leading-[67px] tracking-[-1.104px] text-black">
            10x the output. A fraction of the team.
          </span>
        </div>
        </OneInputDesktop>
      </section>

      {/* =========================================================
          SECTION 7: Don't Take Our Word For It
          ========================================================= */}
      <section aria-labelledby="proof-heading" className="relative overflow-hidden bg-[#E4F1F3]">
        <div
          className="pointer-events-none absolute inset-0 opacity-10"
          style={{ backgroundImage: `url('/marketing/illustrations/grid-bg.png')`, backgroundRepeat: 'repeat', backgroundSize: '24px 24px' }}
        />
        <div className="pointer-events-none absolute top-0 left-1/2 h-[90px] lg:h-[168px] lg:top-[-54px] w-full lg:w-[1598px] -translate-x-1/2 bg-gradient-to-b from-[#FAFAFC] from-50% to-transparent" />

        <div className="relative py-[40px] lg:py-[80px] px-5 sm:px-8 md:px-12 lg:px-24">
          <div className="mx-auto max-w-7xl">
            <div className="mx-auto rounded-[10px] bg-white px-4 pt-[40px] pb-[40px] lg:px-0 lg:pt-[72px] lg:pb-[64px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
              <div className="flex flex-col items-center gap-[24px] lg:gap-[60px]">
                <div className="mx-auto flex max-w-[839px] flex-col items-center gap-[24px] px-4 text-center text-black">
                  <h2 id="proof-heading" className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.3248px] lg:tracking-[-1.7664px]">
                    Don&apos;t take our word for it.
                    <br />
                    <span className="text-marketing-red">This website runs itself.</span>
                  </h2>
                  <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px]">
                    Every article, every image, every update, generated and published automatically by A47 Media&apos;s engine. No editors. No manual work.
                  </p>
                </div>

                {/* Stats cards - stacked on mobile, row on desktop */}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 w-full px-4 lg:px-8">
                  <div className="w-full rounded-[10px] bg-marketing-bg px-[24px] py-[16px] text-center text-black">
                    <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold tracking-[-1.104px]">1,000+</h3>
                    <p className="font-['Montserrat',sans-serif] text-[16px] font-medium tracking-[-0.4416px]">More sources than your team could scan in a year</p>
                  </div>
                  <div className="w-full rounded-[10px] bg-marketing-bg px-[24px] py-[16px] text-center text-black">
                    <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold tracking-[-1.104px]">50,000+</h3>
                    <p className="font-['Montserrat',sans-serif] text-[16px] font-medium tracking-[-0.4416px]">Pieces of content created and published, zero human intervention</p>
                  </div>
                  <div className="w-full rounded-[10px] bg-marketing-bg px-[24px] py-[16px] text-center text-black">
                    <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold tracking-[-1.104px]">7</h3>
                    <p className="font-['Montserrat',sans-serif] text-[16px] font-medium tracking-[-0.4416px]">formats from a single input. Automatically.</p>
                  </div>
                </div>

                {/* CTA button - mobile only (replaces browser mockup) */}
                <div className="lg:hidden px-[11px] w-full max-w-[354px]">
                  <a href="https://a47news.ai/" target="_blank" rel="noopener noreferrer" className="flex w-full items-center justify-center rounded-[8px] bg-marketing-red py-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-marketing-red font-['Montserrat',sans-serif] text-[18px] font-bold leading-[28px] tracking-[0.2365px] text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)]">
                    Visit Live Website<span className="sr-only"> (opens in new tab)</span>
                  </a>
                </div>

                {/* Browser mockup - desktop only */}
                <div className="relative hidden lg:block">
                  <div className="h-[549px] w-[984px] max-w-full overflow-hidden rounded-[13px] border border-[rgba(13,17,55,0.06)] bg-white shadow-[0px_6.56px_26.24px_0px_rgba(13,17,55,0.08)]">
                    <div className="flex h-[58px] items-center gap-[10px] border-b border-[#E5E7EB] bg-[#F9FAFB] px-[20px]">
                      <div className="flex items-start gap-[6.56px]">
                        <div className="h-[10px] w-[10px] rounded-full bg-[#FF6467]" />
                        <div className="h-[10px] w-[10px] rounded-full bg-[#FDC700]" />
                        <div className="h-[10px] w-[10px] rounded-full bg-[#05DF72]" />
                      </div>
                      <div className="flex flex-1 items-center gap-[10px] rounded-[7px] border border-[#E5E7EB] bg-white px-[14px] py-[4px]">
                        <span className="flex items-center gap-[7px]">
                          <span className="inline-block h-[7px] w-[7px] rounded-full bg-[#00C950] opacity-50" />
                          <span className="font-['Montserrat',sans-serif] text-[10px] font-semibold leading-[13px] tracking-[0.246px] text-[#00A63E]">LIVE</span>
                        </span>
                        <span className="font-['Montserrat',sans-serif] text-[11px] font-normal leading-[16px] text-[#364153]">live.a47media.com/news</span>
                      </div>
                    </div>
                    <div className="flex items-center justify-center bg-[#F9FAFB] px-[39px] pt-[39px]">
                      <div className="h-[410px] w-full overflow-hidden border border-dashed border-[rgba(13,17,55,0.15)]">
                        <Image src="/marketing/illustrations/browser-container.png" alt="A47 Media live website preview" width={984} height={410} className="h-full w-full object-cover object-top" />
                      </div>
                    </div>
                  </div>
                  <div className="relative z-10 -mt-[26px] flex justify-center">
                    <a href="https://a47news.ai/" target="_blank" rel="noopener noreferrer" className="inline-flex h-[52px] items-center justify-center rounded-[13px] border-[1.64px] border-[#12122E] bg-marketing-surface-light px-[40px] font-['Montserrat',sans-serif] text-[18px] font-bold leading-[46px] tracking-[0.2365px] text-marketing-navy shadow-[0px_16.4px_24.6px_0px_rgba(175,176,188,0.2),0px_6.56px_9.84px_0px_rgba(175,176,188,0.2)] transition-all duration-300 hover:bg-marketing-surface hover:shadow-[0px_20px_30px_0px_rgba(175,176,188,0.3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
                      Visit Live Website<span className="sr-only"> (opens in new tab)</span>
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="pointer-events-none absolute bottom-0 left-1/2 h-[90px] lg:h-[168px] w-full lg:w-[1598px] -translate-x-1/2 bg-gradient-to-b from-transparent from-50% to-[#FAFAFC]" />
      </section>

      {/* =========================================================
          SECTION 8: Built By a Team That Ships
          ========================================================= */}
      <section aria-labelledby="team-heading" className="px-5 py-[30px] sm:px-8 md:px-12 lg:px-24 lg:py-[32px]">
        <div className="mx-auto flex max-w-7xl flex-col lg:flex-row items-start lg:items-center gap-[60px]">
          <div className="flex w-full lg:max-w-md shrink-0 flex-col gap-[24px]">
            <h2 id="team-heading" className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.3248px] lg:tracking-[-1.7664px] text-black">Built by a team that ships, not talks.</h2>
            <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">A47 was built by engineers and operators who ran content teams at scale. We built the system we wish we had. Now it&apos;s yours.</p>
            <Link href="/about" className="group inline-flex items-center gap-[12px] rounded font-['Montserrat',sans-serif] text-[14px] font-bold leading-[28px] tracking-[0.184px] text-marketing-navy transition-opacity duration-300 hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marketing-red">
              Meet the Team
              <img src="/marketing/icons/right-chevron.svg" alt="" className="h-[24px] w-[24px] transition-transform duration-300 group-hover:translate-x-1" aria-hidden="true" />
            </Link>
          </div>
          <div className="w-full lg:flex-1 overflow-hidden rounded-[10px]">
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
        </div>
      </section>

      {/* =========================================================
          SECTION 9: Purple CTA
          ========================================================= */}
      <section aria-label="Get started" className="relative overflow-hidden">
        <div className="absolute inset-0 bg-[#D5BAFF]" />
        <div className="pointer-events-none absolute inset-0 opacity-10" style={{ backgroundImage: `url('/marketing/illustrations/grid-bg.png')`, backgroundRepeat: 'repeat', backgroundSize: '24px 24px' }} />
        <div className="relative px-5 py-[40px] sm:px-8 md:px-12 lg:px-24">
          <div className="mx-auto flex max-w-7xl flex-col items-center gap-[24px]">
            <div className="flex flex-col items-center gap-[24px]">
              <span className="inline-flex items-center justify-center rounded-[20px] border border-black bg-marketing-navy px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[18px] font-bold leading-[28px] text-white">Get Started</span>
              <div className="flex flex-col items-center w-full max-w-[370px] lg:max-w-none">
                <div className="bg-white px-[16px] py-[8px] lg:px-[29px] text-center">
                  <span className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.3248px] lg:tracking-[-1.7664px] text-black">See A47 run your content operation.</span>
                </div>
                <div className="bg-white px-[16px] py-[9px] lg:px-[22px]">
                  <p className="text-center font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-marketing-navy">
                    Bring us sources, your brand guidelines, and your toughest content challenge. We&apos;ll show you what A47 produces. In your voice, across every format, published everywhere.
                  </p>
                </div>
              </div>
            </div>
            <Link href="/contact" className="inline-flex w-full sm:w-auto px-8 md:px-12 lg:px-16 items-center justify-center rounded-[8px] bg-marketing-red py-[12px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-marketing-red font-['Montserrat',sans-serif] text-[18px] font-bold leading-[28px] tracking-[0.2365px] text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-all duration-300 hover:shadow-[0px_14px_20px_0px_rgba(255,60,81,0.3),0px_6px_8px_0px_rgba(255,60,81,0.3)] hover:brightness-110">
              Get a Demo
            </Link>
          </div>
        </div>
      </section>
    </ParallaxWrapper>
  )
}
