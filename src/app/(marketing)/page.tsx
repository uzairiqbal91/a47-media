import Image from 'next/image'
import Link from 'next/link'

export default function HomePage() {
  return (
    <div className="overflow-hidden">
      {/* =========================================================
          SECTION 1: Hero
          ========================================================= */}
      <section className="relative bg-[#EAEBF2]">
        {/* Radial gradient overlay */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse at 50% 40%, rgba(255,255,255,0.2) 0%, transparent 70%)',
          }}
        />

        <div className="relative mx-auto max-w-[1371px] px-6 pt-[80px] pb-[60px] lg:px-0">
          {/* Center-aligned text block */}
          <div className="mx-auto flex max-w-[721px] flex-col items-center text-center">
            <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold leading-[44px] tracking-[-1.1px] text-[#12122E] lg:text-[64px] lg:leading-[67px] lg:tracking-[-1.7664px]">
              The <span className="text-[#FF3C51]">AI engine</span> behind
              smarter enterprises.
            </h1>

            <p className="mt-[24px] max-w-[580px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[24px] text-[#12122E] lg:text-[20px] lg:leading-[28px]">
              One platform that monitors, creates, and distributes enterprise
              content.
              <br />
              So your team doesn&apos;t have to.
            </p>

            <Link
              href="/contact"
              className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90 lg:px-[80px] lg:text-[18px]"
            >
              Get a Demo
            </Link>
          </div>

          {/* Hero illustration composite */}
          <div className="relative mx-auto mt-[48px] h-[300px] w-full max-w-[900px] lg:mt-[60px] lg:h-[500px]">
            {/* Main hero image - always visible */}
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 lg:translate-x-0 lg:translate-y-0 lg:top-[30px] lg:left-[calc(50%-100px)]">
              <Image
                src="/marketing/photos/hero-main.png"
                alt="A47 platform dashboard preview"
                width={703}
                height={469}
                className="h-auto w-[340px] lg:w-[703px]"
                priority
              />
            </div>

            {/* UI Design element - left side, hidden on mobile */}
            <div className="absolute top-[20px] left-0 hidden lg:block">
              <Image
                src="/marketing/photos/hero-ui-design.png"
                alt="UI design element"
                width={454}
                height={454}
                className="h-auto w-[320px]"
              />
            </div>

            {/* AI icon - top right, hidden on mobile */}
            <div className="absolute top-0 right-[20px] hidden lg:block">
              <Image
                src="/marketing/illustrations/ai-icon.png"
                alt="AI icon"
                width={188}
                height={188}
                className="h-auto w-[140px]"
              />
            </div>

            {/* Arrow flow - connecting, hidden on mobile */}
            <div className="absolute top-[160px] right-[200px] hidden lg:block">
              <Image
                src="/marketing/illustrations/arrow-flow.png"
                alt="Arrow flow"
                width={120}
                height={80}
                className="h-auto w-[120px]"
              />
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 2: Brands That Trust Us
          ========================================================= */}
      <section className="px-6 py-[60px] lg:py-[80px]">
        <div className="mx-auto max-w-[1371px]">
          <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-[32px] font-bold tracking-[-0.88px] text-[#12122E] lg:text-[40px] lg:tracking-[-1.104px]">
            Brands that trust us
          </h2>

          <div className="mt-[40px] flex flex-wrap items-center justify-center gap-[40px] lg:gap-[80px]">
            <Image
              src="/marketing/logos/daman-markets.png"
              alt="Daman Markets"
              width={206}
              height={58}
              className="h-auto w-[160px] lg:w-[206px]"
            />
            <Image
              src="/marketing/logos/weyco.png"
              alt="Weyco"
              width={139}
              height={57}
              className="h-auto w-[100px] lg:w-[139px]"
            />
            <Image
              src="/marketing/logos/header-logo.png"
              alt="A47 Media"
              width={224}
              height={75}
              className="h-auto w-[170px] lg:w-[224px]"
            />
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 3: Problem Statement Card
          ========================================================= */}
      <section className="px-6 py-[40px] lg:py-[80px]">
        <div className="relative mx-auto max-w-[1371px] overflow-hidden rounded-[10px] bg-white shadow-[0px_20px_30px_0px_rgba(0,0,0,0.05)]">
          <div className="flex flex-col lg:flex-row">
            {/* Left side */}
            <div className="flex-1 px-6 py-[40px] lg:px-[60px] lg:py-[60px]">
              <p className="font-['Montserrat',sans-serif] text-[16px] font-bold leading-[24px] text-[#12122E] lg:text-[18px]">
                Enterprise content demands are growing. Your team isn&apos;t.
              </p>

              <div className="mt-[16px] h-[3px] w-full max-w-[518px] bg-[#EAEBF2]" />

              <div className="mt-[32px] flex flex-col gap-[4px]">
                <span className="font-['Saira_Semi_Condensed',sans-serif] text-[32px] font-normal leading-[40px] text-[rgba(255,60,81,0.5)] lg:text-[44px] lg:leading-[51px]">
                  More channels.
                </span>
                <span className="font-['Saira_Semi_Condensed',sans-serif] text-[38px] font-medium leading-[44px] text-[rgba(255,60,81,0.6)] lg:text-[52px] lg:leading-[51px]">
                  More formats.
                </span>
                <span className="font-['Saira_Semi_Condensed',sans-serif] text-[42px] font-semibold leading-[46px] text-[rgba(255,60,81,0.7)] lg:text-[57px] lg:leading-[53px]">
                  More markets.
                </span>
                <span className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold leading-[44px] text-[rgba(255,60,81,0.8)] lg:text-[54px] lg:leading-[51px]">
                  Same headcount.
                </span>
                <span className="mt-[8px] font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-extrabold leading-[44px] text-[#4E5068] lg:text-[64px] lg:leading-[63px]">
                  A47 closes the gap.
                </span>
              </div>
            </div>

            {/* Right side - illustration */}
            <div className="relative flex flex-1 items-center justify-center px-6 py-[40px] lg:py-[60px]">
              <div className="relative">
                <Image
                  src="/marketing/illustrations/circle-bg.png"
                  alt=""
                  width={500}
                  height={500}
                  className="h-auto w-[280px] lg:w-[440px]"
                  aria-hidden="true"
                />
                <div className="absolute inset-0 flex items-center justify-center">
                  <Image
                    src="/marketing/photos/platform-preview.png"
                    alt="A47 platform preview"
                    width={450}
                    height={300}
                    className="h-auto w-[240px] lg:w-[380px]"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 4: The A47 Platform
          ========================================================= */}
      <section className="px-6 py-[40px] lg:py-[80px]">
        <div className="mx-auto max-w-[1371px]">
          <div className="mx-auto flex max-w-[800px] flex-col items-center text-center">
            {/* Pill badge */}
            <span className="inline-block rounded-[20px] bg-[#EAEBF2] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[16px] font-bold text-[#12122E] lg:text-[18px]">
              The A47 Platform
            </span>

            <h2 className="mt-[24px] font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] text-[#12122E] lg:text-[64px] lg:leading-[67px]">
              The content operations platform built for enterprises
            </h2>

            <p className="mt-[20px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[21px] text-[#4E5068] lg:text-[16px] lg:leading-[23px]">
              A47 connects source monitoring, content generation, brand
              intelligence, and multi-channel distribution into a single
              automated system. Corecast monitors. Canvas generates. Imprint
              matches your voice. Resonance publishes. Operators automate. One
              platform replaces five vendors.
            </p>
          </div>

          {/* Two cards */}
          <div className="mt-[48px] grid grid-cols-1 gap-[24px] lg:grid-cols-2">
            {/* Card 1: Corecast & Canvas */}
            <Link
              href="/platform/content-video"
              className="group overflow-hidden rounded-[10px] bg-white shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)] transition-shadow hover:shadow-[0px_25px_40px_0px_rgba(0,0,0,0.1)]"
            >
              <div className="flex h-[220px] items-center justify-center bg-[#F4EDFF]">
                <Image
                  src="/marketing/illustrations/corecast-canvas-card.png"
                  alt="Corecast & Canvas"
                  width={500}
                  height={200}
                  className="h-auto max-h-[200px] w-auto max-w-full object-contain px-[20px]"
                />
              </div>
              <div className="px-[24px] py-[24px]">
                <div className="flex items-center justify-between">
                  <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-[#12122E]">
                    Corecast &amp; Canvas
                  </h3>
                  <Image
                    src="/marketing/icons/right-chevron.png"
                    alt=""
                    width={24}
                    height={24}
                    className="h-[24px] w-[24px] transition-transform group-hover:translate-x-1"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-[4px] font-['Montserrat',sans-serif] text-[14px] font-medium text-[#4E5068]">
                  Intelligence and generation
                </p>
              </div>
            </Link>

            {/* Card 2: Imprint & Resonance */}
            <Link
              href="/platform/social-branding"
              className="group overflow-hidden rounded-[10px] bg-white shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)] transition-shadow hover:shadow-[0px_25px_40px_0px_rgba(0,0,0,0.1)]"
            >
              <div className="flex h-[220px] items-center justify-center bg-[#FFEEED]">
                <Image
                  src="/marketing/illustrations/imprint-resonance-card.png"
                  alt="Imprint & Resonance"
                  width={500}
                  height={200}
                  className="h-auto max-h-[200px] w-auto max-w-full object-contain px-[20px]"
                />
              </div>
              <div className="px-[24px] py-[24px]">
                <div className="flex items-center justify-between">
                  <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-[24px] font-bold text-[#12122E]">
                    Imprint &amp; Resonance
                  </h3>
                  <Image
                    src="/marketing/icons/right-chevron.png"
                    alt=""
                    width={24}
                    height={24}
                    className="h-[24px] w-[24px] transition-transform group-hover:translate-x-1"
                    aria-hidden="true"
                  />
                </div>
                <p className="mt-[4px] font-['Montserrat',sans-serif] text-[14px] font-medium text-[#4E5068]">
                  Brand and distribution
                </p>
              </div>
            </Link>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 5: Everything Your Content Operation Needs (Pink CTA)
          ========================================================= */}
      <section className="bg-[#FFEEED] px-6 py-[60px] lg:px-[100px] lg:py-[80px]">
        <div className="mx-auto max-w-[1371px]">
          <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] text-[#12122E] lg:text-[64px] lg:leading-[67px]">
            Everything your content operation needs.{' '}
            <span className="text-[#FF3C51]">One platform.</span>
          </h2>

          <div className="mt-[40px] flex justify-center">
            <Link
              href="/contact"
              className="inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90 lg:px-[80px] lg:text-[18px]"
            >
              Want to know more?
            </Link>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 6: One Input. Everything Else. (Diagram)
          ========================================================= */}
      <section className="px-6 py-[60px] lg:py-[100px]">
        <div className="mx-auto max-w-[1371px]">
          <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] text-[#12122E] lg:text-[64px] lg:leading-[67px]">
            One input. Everything else.
          </h2>

          <p className="mx-auto mt-[20px] max-w-[700px] text-center font-['Montserrat',sans-serif] text-[14px] font-medium leading-[21px] text-[#4E5068] lg:text-[16px] lg:leading-[23px]">
            Give A47 a single source. Corecast processes it. Canvas generates
            every format. Imprint matches your voice. Resonance publishes
            everywhere.
          </p>

          {/* Diagram area */}
          <div className="relative mx-auto mt-[60px] max-w-[1000px]">
            {/* Floating bubbles - left side (hidden on mobile) */}
            <div className="absolute top-[20px] left-0 hidden flex-col gap-[20px] lg:flex">
              {/* Video */}
              <div className="flex items-center gap-[12px]">
                <div className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-[#F4EDFF]">
                  <Image
                    src="/marketing/icons/play.png"
                    alt=""
                    width={24}
                    height={24}
                    className="h-[24px] w-[24px]"
                    aria-hidden="true"
                  />
                </div>
                <span className="font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                  Video
                </span>
              </div>
              {/* Articles */}
              <div className="flex items-center gap-[12px]">
                <div className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-[#FFEEED]">
                  <Image
                    src="/marketing/icons/article.png"
                    alt=""
                    width={24}
                    height={24}
                    className="h-[24px] w-[24px]"
                    aria-hidden="true"
                  />
                </div>
                <span className="font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                  Articles
                </span>
              </div>
              {/* Podcast */}
              <div className="flex items-center gap-[12px]">
                <div className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-[#E4F1F3]">
                  <Image
                    src="/marketing/icons/podcast.png"
                    alt=""
                    width={24}
                    height={24}
                    className="h-[24px] w-[24px]"
                    aria-hidden="true"
                  />
                </div>
                <span className="font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                  Podcast
                </span>
              </div>
            </div>

            {/* Floating bubbles - right side (hidden on mobile) */}
            <div className="absolute top-[10px] right-0 hidden flex-col gap-[20px] lg:flex">
              {/* Short Post */}
              <div className="flex items-center gap-[12px]">
                <span className="font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                  Short Post
                </span>
                <div className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-[#FFF6AA]">
                  <Image
                    src="/marketing/icons/short-post.png"
                    alt=""
                    width={24}
                    height={24}
                    className="h-[24px] w-[24px]"
                    aria-hidden="true"
                  />
                </div>
              </div>
              {/* Carousel */}
              <div className="flex items-center gap-[12px]">
                <span className="font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                  Carousel
                </span>
                <div className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-[#D5BAFF]">
                  <Image
                    src="/marketing/icons/carousel.png"
                    alt=""
                    width={24}
                    height={24}
                    className="h-[24px] w-[24px]"
                    aria-hidden="true"
                  />
                </div>
              </div>
              {/* Long Post */}
              <div className="flex items-center gap-[12px]">
                <span className="font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                  Long Post
                </span>
                <div className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-[#FFEEED]">
                  <Image
                    src="/marketing/icons/long-post.png"
                    alt=""
                    width={24}
                    height={24}
                    className="h-[24px] w-[24px]"
                    aria-hidden="true"
                  />
                </div>
              </div>
              {/* Newsletter */}
              <div className="flex items-center gap-[12px]">
                <span className="font-['Montserrat',sans-serif] text-[14px] font-semibold text-[#12122E]">
                  Newsletter
                </span>
                <div className="flex h-[56px] w-[56px] items-center justify-center rounded-full bg-[#E4F1F3]">
                  <Image
                    src="/marketing/icons/newsletter.png"
                    alt=""
                    width={24}
                    height={24}
                    className="h-[24px] w-[24px]"
                    aria-hidden="true"
                  />
                </div>
              </div>
            </div>

            {/* Center browser mockup card */}
            <div className="mx-auto max-w-[480px] rounded-[12px] bg-white shadow-[0px_20px_40px_0px_rgba(0,0,0,0.08)]">
              {/* Browser chrome */}
              <div className="flex items-center gap-[8px] rounded-t-[12px] border-b border-[#EAEBF2] px-[16px] py-[12px]">
                <div className="h-[12px] w-[12px] rounded-full bg-[#FF5F57]" />
                <div className="h-[12px] w-[12px] rounded-full bg-[#FEBC2E]" />
                <div className="h-[12px] w-[12px] rounded-full bg-[#28C840]" />
                <div className="ml-[12px] flex-1 rounded-[6px] bg-[#F5F6FC] px-[12px] py-[6px]">
                  <span className="font-['Montserrat',sans-serif] text-[12px] text-[#7D7F91]">
                    https://news-source.com/article
                  </span>
                </div>
              </div>
              {/* Skeleton content */}
              <div className="space-y-[16px] p-[24px]">
                <div className="h-[12px] w-[85%] rounded-[4px] bg-[#EAEBF2]" />
                <div className="h-[12px] w-[70%] rounded-[4px] bg-[#EAEBF2]" />
                <div className="h-[12px] w-[90%] rounded-[4px] bg-[#EAEBF2]" />
                <div className="h-[80px] w-full rounded-[8px] bg-[#F5F6FC]" />
                <div className="h-[12px] w-[75%] rounded-[4px] bg-[#EAEBF2]" />
                <div className="h-[12px] w-[60%] rounded-[4px] bg-[#EAEBF2]" />
                <div className="h-[12px] w-[80%] rounded-[4px] bg-[#EAEBF2]" />
              </div>
            </div>
          </div>

          {/* Yellow highlight bar */}
          <div className="mt-[48px] flex justify-center">
            <span className="inline-block bg-[#FFF6AA] px-[19px] py-[4px] font-['Saira_Semi_Condensed',sans-serif] text-[28px] font-bold text-[#12122E] lg:text-[40px]">
              10x the output. A fraction of the team.
            </span>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 7: Don't Take Our Word For It (Stats + Browser)
          ========================================================= */}
      <section className="relative overflow-hidden bg-[#E4F1F3]">
        {/* Grid pattern overlay */}
        <div
          className="pointer-events-none absolute inset-0 opacity-10"
          style={{
            backgroundImage: `url('/marketing/illustrations/grid-bg.png')`,
            backgroundRepeat: 'repeat',
            backgroundSize: '200px',
          }}
        />

        {/* Top gradient fade */}
        <div className="pointer-events-none absolute top-0 right-0 left-0 h-[80px] bg-gradient-to-b from-[#FAFAFC] to-transparent" />

        <div className="relative px-6 py-[80px] lg:px-[100px] lg:py-[120px]">
          <div className="mx-auto max-w-[1371px]">
            {/* White card container */}
            <div className="mx-auto max-w-[1100px] rounded-[10px] bg-white px-6 py-[40px] shadow-[0px_20px_30px_0px_rgba(0,0,0,0.05)] lg:px-[60px] lg:py-[60px]">
              <div className="mx-auto max-w-[800px] text-center">
                <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] text-[#12122E] lg:text-[64px] lg:leading-[67px]">
                  Don&apos;t take our word for it.
                  <br />
                  <span className="text-[#FF3C51]">
                    This website runs itself.
                  </span>
                </h2>

                <p className="mt-[20px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[21px] text-[#4E5068] lg:text-[16px] lg:leading-[23px]">
                  Every article, every image, every update, generated and
                  published automatically by A47 Media&apos;s engine. No
                  editors. No manual work.
                </p>
              </div>

              {/* Stat cards */}
              <div className="mt-[40px] grid grid-cols-1 gap-[16px] lg:grid-cols-3">
                <div className="rounded-[10px] bg-[#FAFAFC] px-[24px] py-[16px]">
                  <p className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold text-[#12122E]">
                    1,000+
                  </p>
                  <p className="mt-[4px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] text-[#4E5068] lg:text-[16px]">
                    More sources than your team could scan in a year
                  </p>
                </div>
                <div className="rounded-[10px] bg-[#FAFAFC] px-[24px] py-[16px]">
                  <p className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold text-[#12122E]">
                    50,000+
                  </p>
                  <p className="mt-[4px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] text-[#4E5068] lg:text-[16px]">
                    Pieces of content created and published, zero human
                    intervention
                  </p>
                </div>
                <div className="rounded-[10px] bg-[#FAFAFC] px-[24px] py-[16px]">
                  <p className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold text-[#12122E]">
                    7
                  </p>
                  <p className="mt-[4px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] text-[#4E5068] lg:text-[16px]">
                    formats from a single input. Automatically.
                  </p>
                </div>
              </div>

              {/* Browser mockup */}
              <div className="mt-[40px] overflow-hidden rounded-[10px] border border-[#EAEBF2]">
                {/* Mac window chrome */}
                <div className="flex items-center gap-[8px] border-b border-[#EAEBF2] bg-[#F5F6FC] px-[16px] py-[10px]">
                  <div className="h-[12px] w-[12px] rounded-full bg-[#FF5F57]" />
                  <div className="h-[12px] w-[12px] rounded-full bg-[#FEBC2E]" />
                  <div className="h-[12px] w-[12px] rounded-full bg-[#28C840]" />
                  <div className="ml-[12px] flex flex-1 items-center gap-[8px] rounded-[6px] bg-white px-[12px] py-[6px]">
                    <span className="inline-flex items-center gap-[4px]">
                      <span className="inline-block h-[8px] w-[8px] rounded-full bg-[#28C840]" />
                      <span className="font-['Montserrat',sans-serif] text-[11px] font-bold text-[#28C840]">
                        LIVE
                      </span>
                    </span>
                    <span className="font-['Montserrat',sans-serif] text-[12px] text-[#7D7F91]">
                      live.a47media.com/news
                    </span>
                  </div>
                </div>
                {/* Browser content */}
                <div className="relative">
                  <Image
                    src="/marketing/illustrations/browser-container.png"
                    alt="A47 Media live website preview"
                    width={1000}
                    height={500}
                    className="h-auto w-full"
                  />
                </div>
              </div>

              {/* Visit button */}
              <div className="mt-[32px] flex justify-center">
                <a
                  href="https://a47news.ai/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block rounded-[8px] border border-[#12122E] bg-[#F5F6FC] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[16px] font-bold text-[#12122E] transition-colors hover:bg-[#EAEBF2] lg:px-[80px] lg:text-[18px]"
                >
                  Visit Live Website
                </a>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom gradient fade */}
        <div className="pointer-events-none absolute right-0 bottom-0 left-0 h-[80px] bg-gradient-to-t from-[#FAFAFC] to-transparent" />
      </section>

      {/* =========================================================
          SECTION 8: Built By a Team That Ships
          ========================================================= */}
      <section className="px-6 py-[60px] lg:py-[100px]">
        <div className="mx-auto max-w-[1371px]">
          <div className="flex flex-col items-center gap-[40px] lg:flex-row lg:gap-[60px]">
            {/* Left column */}
            <div className="w-full lg:w-[500px] lg:shrink-0">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[40px] text-[#12122E] lg:text-[64px] lg:leading-[67px]">
                Built by a team that ships, not talks.
              </h2>

              <p className="mt-[20px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[21px] text-[#4E5068] lg:text-[16px] lg:leading-[23px]">
                A47 was built by engineers and operators who ran content teams at
                scale. We built the system we wish we had. Now it&apos;s yours.
              </p>

              <Link
                href="/about"
                className="mt-[24px] inline-flex items-center gap-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E] transition-opacity hover:opacity-70"
              >
                Meet the Team
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                >
                  <path
                    d="M3.333 8h9.334M8.667 4l4 4-4 4"
                    stroke="#12122E"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </Link>
            </div>

            {/* Right column - team photo */}
            <div className="w-full flex-1">
              <div className="overflow-hidden rounded-[10px] bg-[#7D7F91]">
                <Image
                  src="/marketing/photos/team-photo.png"
                  alt="A47 Media team"
                  width={800}
                  height={500}
                  className="h-auto w-full object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =========================================================
          SECTION 9: See A47 Run Your Content Operation (Purple CTA)
          ========================================================= */}
      <section className="relative overflow-hidden bg-[#D5BAFF]">
        {/* Grid pattern overlay */}
        <div
          className="pointer-events-none absolute inset-0 opacity-10"
          style={{
            backgroundImage: `url('/marketing/illustrations/grid-bg.png')`,
            backgroundRepeat: 'repeat',
            backgroundSize: '200px',
          }}
        />

        <div className="relative px-6 py-[40px] lg:px-[100px] lg:py-[40px]">
          <div className="mx-auto max-w-[1371px]">
            <div className="flex flex-col items-center text-center">
              {/* Pill badge */}
              <span className="inline-block rounded-[20px] bg-[#12122E] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white lg:text-[18px]">
                Get Started
              </span>

              {/* Title with white highlight boxes */}
              <h2 className="mt-[24px] font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[44px] text-[#12122E] lg:text-[64px] lg:leading-[76px]">
                <span className="inline bg-white px-[12px] py-[4px] decoration-clone lg:px-[29px] lg:py-[8px]">
                  See A47 run your
                </span>
                <br />
                <span className="inline bg-white px-[12px] py-[4px] decoration-clone lg:px-[29px] lg:py-[8px]">
                  content operation.
                </span>
              </h2>

              {/* Subtitle with white bg */}
              <p className="mt-[20px] inline bg-white px-[16px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[21px] text-[#12122E] lg:px-[29px] lg:text-[16px] lg:leading-[23px]">
                Bring your sources, your brand guidelines, and your toughest
                content challenge.
                <br className="hidden lg:block" /> We&apos;ll show you what A47
                produces. In your voice, across every format, published
                everywhere.
              </p>

              {/* CTA button */}
              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-[#FF3C51] px-[48px] py-[12px] font-['Montserrat',sans-serif] text-[16px] font-bold text-white shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2),0px_4px_6px_0px_rgba(255,60,81,0.2)] transition-opacity hover:opacity-90 lg:px-[80px] lg:text-[18px]"
              >
                Get a Demo
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
