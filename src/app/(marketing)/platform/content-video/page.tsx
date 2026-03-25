import type { Metadata } from 'next'
import Image from 'next/image'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Content & Video' }

export default function ContentVideoPage() {
  return (
    <div className="bg-marketing-bg">
      {/* ── Hero ── */}
      <section className="bg-[#F4EDFF]">
        <div className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 pt-[81px] pb-[80px]">
          <div className="flex flex-col gap-[40px] lg:flex-row lg:items-start lg:gap-16 xl:gap-24">
            {/* Left */}
            <div className="w-full lg:flex-1 lg:shrink-0">
              <span className="inline-block rounded-full bg-[#D5BAFF] px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-marketing-navy">
                Content &amp; Video
              </span>

              <h1 className="mt-[32px] font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px] text-black">
                Automate every format from a single source
              </h1>

              <p className="mt-[32px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
                Corecast monitors internet sources. Canvas generates video,
                podcasts, articles, carousels, newsletters, and social posts
                from a single input. Imprint ensures everything sounds like you.
              </p>

              <Link
                href="/contact"
                className="mt-[32px] inline-block rounded-[8px] bg-marketing-red w-full sm:w-auto px-8 md:px-12 lg:px-16 py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white text-center shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            {/* Right — Hero picture composition */}
            <div className="relative h-[300px] w-full md:h-[412px] lg:w-[621px] lg:shrink-0 overflow-hidden rounded-[10px]">
              <Image
                src="/marketing/platform/cv/hero-composition.png"
                alt="Content & Video platform"
                fill
                sizes="(max-width: 1024px) 100vw, 621px"
                className="object-contain"
                priority
              />
            </div>
          </div>
        </div>
      </section>

      {/* ── How Content & Video works ── */}
      <section className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-[90px]">
        <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight text-black">
          How Content &amp; Video works
        </h2>

        <div className="mt-[58px] grid grid-cols-1 md:grid-cols-3 gap-[24px]">
          {[
            {
              num: '1',
              title: 'Corecast monitors your sources',
              desc: 'News sites, RSS feeds, social platforms, competitor pages, regulatory databases, custom sources. Corecast ingests and ranks everything relevant to your brand.',
            },
            {
              num: '2',
              title: 'Canvas generates every format',
              desc: 'A news article. A URL. A brief. A product page. Canvas takes any source and treats it as raw material — generating video, podcasts, articles, carousels, newsletters, and social posts.',
            },
            {
              num: '3',
              title: 'Resonance distributes everywhere',
              desc: 'Content is formatted correctly for every platform and published across all channels simultaneously. LinkedIn, Instagram, X, email, your CMS. One click.',
            },
          ].map((card) => (
            <div
              key={card.num}
              className="rounded-[10px] border-t-[3px] border-[#7C3AED] bg-white px-[16px] pt-[24px] pb-[24px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]"
            >
              <span className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold leading-[60px] text-[#7C3AED]">
                {card.num}
              </span>
              <h3 className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-bold text-black">
                {card.title}
              </h3>
              <p className="mt-[24px] font-['Montserrat',sans-serif] text-[14px] font-medium leading-[20px] text-marketing-text-secondary">
                {card.desc}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-[58px]">
          <p className="text-center font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
            See this working live. Our news website is fully powered by A47.
          </p>
          <div className="mt-[24px] flex justify-center">
            <a
              href="https://a47news.ai/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block rounded-[8px] bg-marketing-red w-full sm:w-auto px-8 md:px-12 lg:px-16 py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white text-center shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
            >
              Visit Live Website
            </a>
          </div>
        </div>
      </section>

      {/* ── Corecast Feature Row ── */}
      <section className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-[90px]">
        <div className="flex flex-col gap-[40px] lg:flex-row lg:items-center lg:gap-[60px]">
          <div className="w-full lg:flex-1 lg:shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight text-black">
              Corecast monitors 1,000+ sources in real time
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Not just headlines. Full analysis, relevance filtering, and
              verification. Your team starts every morning with the stories that
              matter, already surfaced and ready.
            </p>
            <Link
              href="/platform/content-video/corecast"
              className="mt-[24px] inline-flex items-center gap-[12px] font-['Montserrat',sans-serif] text-[14px] font-bold text-marketing-navy transition hover:opacity-70"
            >
              Learn more about Corecast
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <path d="M5 12H19M19 12L12 5M19 12L12 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </div>

          {/* Corecast illustration */}
          <div className="relative h-[400px] w-full lg:flex-1 lg:shrink-0 overflow-hidden rounded-[10px] bg-[#F4EDFF]">
            <Image
              src="/marketing/platform/cv/illust-corecast.png"
              alt="Corecast monitors 1,000+ sources in real time"
              fill
              sizes="(max-width: 1024px) 100vw, 655px"
              className="object-contain"
            />
          </div>
        </div>
      </section>

      {/* ── Canvas Feature Row ── */}
      <section className="mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-[90px]">
        <div className="flex flex-col gap-[40px] lg:flex-row lg:items-center lg:gap-[60px]">
          {/* Canvas illustration */}
          <div className="relative h-[400px] w-full lg:flex-1 lg:shrink-0 overflow-hidden rounded-[10px] bg-[#F4EDFF]">
            <Image
              src="/marketing/platform/cv/illust-canvas.png"
              alt="Canvas generates every format automatically"
              fill
              sizes="(max-width: 1024px) 100vw, 655px"
              className="object-contain"
            />
          </div>

          <div className="w-full lg:flex-1 lg:shrink-0">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight text-black">
              Canvas generates every format automatically
            </h2>
            <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Branded video, podcast episodes, articles, carousels, newsletters,
              and social posts. All from one input. Using your templates. In your
              voice. Ready to publish.
            </p>
            <Link
              href="/platform/content-video/canvas"
              className="mt-[24px] inline-flex items-center gap-[12px] font-['Montserrat',sans-serif] text-[14px] font-bold text-marketing-navy transition hover:opacity-70"
            >
              Learn more about Canvas
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
                <path d="M5 12H19M19 12L12 5M19 12L12 19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </Link>
          </div>
        </div>
      </section>

      {/* ── Use Cases ── */}
      <section className="relative overflow-hidden">
        {/* Top gradient fade from page bg */}
        <div className="absolute left-0 right-0 top-[-54px] h-[168px] bg-gradient-to-b from-marketing-bg to-transparent" />
        {/* Background */}
        <div className="absolute inset-0 bg-[#F4EDFF]" />
        {/* Grid pattern */}
        <div
          className="pointer-events-none absolute inset-0 opacity-10"
          style={{
            backgroundImage: 'linear-gradient(to right, #12122E 1px, transparent 1px), linear-gradient(to bottom, #12122E 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />
        {/* Bottom gradient fade to page bg */}
        <div className="absolute left-0 right-0 bottom-0 h-[168px] bg-gradient-to-b from-transparent to-marketing-bg" />

        <div className="relative mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-[104px]">
          <div className="rounded-[10px] bg-white px-[81px] py-[49px] shadow-[0px_25px_30px_0px_rgba(0,0,0,0.05)]">
            <div className="mx-auto max-w-[839px] text-center">
              <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight tracking-[-1.7664px] text-black">
                Content &amp; Video use cases
              </h2>
              <p className="mt-[24px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
                Every article, every image, every update. Generated and published
                automatically by A47 Media&apos;s engine. No editors. No manual
                work.
              </p>
            </div>

            <div className="mt-[60px] grid grid-cols-1 gap-[32px] px-4 md:grid-cols-3 md:gap-[60px] md:px-[81px]">
              {[
                {
                  icon: '/marketing/platform/cv/usecase-icon-monitor.png',
                  title: 'Webinar to full content pack',
                  desc: '12 editors replaced by Corecast + Canvas + Resonance. Output up 5x. Headcount down 75%.',
                },
                {
                  icon: '/marketing/platform/cv/usecase-icon-campaign.png',
                  title: 'Keynote to multi-channel campaign',
                  desc: 'Canvas generates branded video from published articles. Zero to 10+ videos per day.',
                },
                {
                  icon: '/marketing/platform/cv/usecase-icon-audio.png',
                  title: 'Blog to video/audio series',
                  desc: 'Canvas generates podcast episodes from articles and interviews using AI voice matching through Imprint.',
                },
              ].map((uc) => (
                <div key={uc.title} className="rounded-[10px] bg-marketing-bg p-[24px]">
                  <div className="mb-[22px] h-[30px] w-[30px]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={uc.icon} alt="" className="h-full w-full" aria-hidden="true" />
                  </div>
                  <h3 className="font-['Montserrat',sans-serif] text-[20px] font-bold tracking-[-0.552px] text-black">
                    {uc.title}
                  </h3>
                  <p className="mt-[16px] font-['Montserrat',sans-serif] text-[16px] font-medium tracking-[-0.4416px] text-black">
                    {uc.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ── CTA ── */}
      <section className="relative overflow-hidden bg-[#D5BAFF]">
        <div
          className="pointer-events-none absolute inset-0 opacity-10"
          style={{
            backgroundImage: 'linear-gradient(to right, #12122E 1px, transparent 1px), linear-gradient(to bottom, #12122E 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />

        <div className="relative mx-auto max-w-screen-2xl px-5 sm:px-8 md:px-12 lg:px-24 py-[80px]">
          <div className="flex flex-col items-center gap-[24px] text-center">
            <span className="inline-block rounded-[20px] bg-marketing-navy px-[24px] py-[8px] font-['Montserrat',sans-serif] text-[14px] font-bold text-white">
              Get Started
            </span>

            <h2 className="inline-block bg-white px-[29px] py-[8px] font-['Saira_Semi_Condensed',sans-serif] text-3xl md:text-4xl lg:text-5xl xl:text-6xl font-bold leading-tight text-black">
              See Content &amp; Video in action
            </h2>

            <p className="inline-block bg-white px-[22px] py-[9px] font-['Montserrat',sans-serif] text-[16px] font-medium leading-[23px] text-black">
              Bring a URL or a brief. We&apos;ll show you what comes out. In your
              voice, in every format.
            </p>

            <Link
              href="/contact"
              className="mt-[24px] inline-block rounded-[8px] bg-marketing-red w-full sm:w-auto px-8 md:px-12 lg:px-16 py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white text-center shadow-[0px_10px_15px_0px_rgba(255,60,81,0.2)] transition hover:opacity-90"
            >
              Get a Demo
            </Link>
          </div>
        </div>
      </section>
    </div>
  )
}
