import type { Metadata } from 'next'
import Link from 'next/link'

export const metadata: Metadata = { title: 'Content & Video' }

export default function ContentVideoPage() {
  return (
    <div className="bg-[#FAFAFC]">
      {/* ── Section 1: Hero ── */}
      <section className="bg-[#F4EDFF]">
        <div className="mx-auto max-w-[1400px] px-6 py-10 lg:px-20 lg:py-24">
          <div className="flex flex-col items-center gap-12 lg:flex-row lg:items-start lg:gap-16">
            {/* Left */}
            <div className="flex flex-1 flex-col items-start gap-6">
              <span className="inline-block rounded-full bg-[#D5BAFF] px-6 py-2 font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E]">
                Content &amp; Video
              </span>

              <h1 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.05] tracking-[-1.7664px] text-black lg:text-[64px] lg:leading-[67px]">
                Automate every format from a single source
              </h1>

              <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
                Corecast monitors internet sources. Canvas generates video,
                podcasts, articles, carousels, newsletters, and social posts
                from a single input. Imprint ensures everything sounds like you.
              </p>

              <Link
                href="/contact"
                className="inline-block rounded-[8px] bg-[#FF3C51] px-[80px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-md transition hover:opacity-90"
              >
                Get a Demo
              </Link>
            </div>

            {/* Right — placeholder illustration */}
            <div className="h-[300px] w-full flex-shrink-0 rounded-lg bg-[#E8D5FF] lg:h-[412px] lg:w-[621px]" />
          </div>

          {/* Search bar mockup */}
          <div className="mx-auto mt-12 flex max-w-[700px] items-center gap-3 rounded-lg bg-white px-6 py-4 shadow-lg">
            {/* Search icon */}
            <svg
              className="h-5 w-5 flex-shrink-0 text-[#9CA3AF]"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 21l-4.35-4.35M11 19a8 8 0 100-16 8 8 0 000 16z"
              />
            </svg>
            <span className="font-['Montserrat',sans-serif] text-[16px] text-[#9CA3AF]">
              mtpublish.com
            </span>
          </div>
        </div>
      </section>

      {/* ── Section 2: How Content & Video Works ── */}
      <section className="mx-auto max-w-[1400px] px-6 py-16 lg:px-20 lg:py-28">
        <h2 className="mb-16 text-center font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold text-black lg:text-[64px]">
          How Content &amp; Video works
        </h2>

        <div className="grid grid-cols-1 gap-[24px] md:grid-cols-3">
          {[
            {
              num: '1',
              title: 'Corecast monitors your sources',
              desc: 'A news article. A URL. A brief. A product page. Canvas takes any source and treats it as raw material for everything that follows.',
            },
            {
              num: '2',
              title: 'Canvas generates every format',
              desc: 'A news article. A URL. A brief. A product page. Canvas takes any source and treats it as raw material for everything that follows.',
            },
            {
              num: '3',
              title: 'Imprint matches your voice',
              desc: 'A news article. A URL. A brief. A product page. Canvas takes any source and treats it as raw material for everything that follows.',
            },
          ].map((card) => (
            <div
              key={card.num}
              className="rounded-lg border-t-[3px] border-[#7C3AED] bg-white p-6 shadow-sm"
            >
              <span className="font-['Saira_Semi_Condensed',sans-serif] text-[40px] font-bold text-[#7C3AED]">
                {card.num}
              </span>
              <h3 className="mt-2 font-['Montserrat',sans-serif] text-[16px] font-bold text-black">
                {card.title}
              </h3>
              <p className="mt-2 font-['Montserrat',sans-serif] text-[14px] text-[#4E5068]">
                {card.desc}
              </p>
            </div>
          ))}
        </div>

        <p className="mt-12 text-center font-['Montserrat',sans-serif] text-[16px] font-medium text-black">
          See this working live. Our news website is fully powered by A47.
        </p>

        <div className="mt-6 text-center">
          <a
            href="https://a47news.ai/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-block rounded-[8px] bg-[#FF3C51] px-10 py-3 font-['Montserrat',sans-serif] text-[16px] font-bold text-white transition hover:opacity-90"
          >
            Visit Live Website
          </a>
        </div>
      </section>

      {/* ── Section 3: Corecast Feature Row ── */}
      <section className="mx-auto max-w-[1400px] px-6 py-16 lg:px-20 lg:py-28">
        <div className="flex flex-col items-center gap-12 lg:flex-row lg:gap-16">
          {/* Text left */}
          <div className="flex flex-1 flex-col gap-5">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.05] text-black lg:text-[64px] lg:leading-[67px]">
              Corecast monitors 1,000+ sources in real time
            </h2>
            <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
              Not just headlines. Full analysis, relevance filtering, and
              verification. Your team starts every morning with the stories that
              matter, already surfaced and ready.
            </p>
            <Link
              href="/platform/content-video/corecast"
              className="font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E] transition hover:underline"
            >
              Learn more about Corecast &rarr;
            </Link>
          </div>

          {/* Illustration right */}
          <div className="h-[300px] w-full flex-1 rounded-lg bg-[#F4EDFF] lg:h-[400px]" />
        </div>
      </section>

      {/* ── Section 4: Canvas Feature Row ── */}
      <section className="mx-auto max-w-[1400px] px-6 py-16 lg:px-20 lg:py-28">
        <div className="flex flex-col-reverse items-center gap-12 lg:flex-row lg:gap-16">
          {/* Illustration left */}
          <div className="h-[300px] w-full flex-1 rounded-lg bg-[#F4EDFF] lg:h-[400px]" />

          {/* Text right */}
          <div className="flex flex-1 flex-col gap-5">
            <h2 className="font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold leading-[1.05] text-black lg:text-[64px] lg:leading-[67px]">
              Canvas generates every format automatically
            </h2>
            <p className="font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
              Branded video, podcast episodes, articles, carousels, newsletters,
              and social posts. All from one input. Using your templates. In your
              voice. Ready to publish.
            </p>
            <Link
              href="/platform/content-video/canvas"
              className="font-['Montserrat',sans-serif] text-[14px] font-bold text-[#12122E] transition hover:underline"
            >
              Learn more about Canvas &rarr;
            </Link>
          </div>
        </div>
      </section>

      {/* ── Section 5: Use Cases ── */}
      <section className="bg-[#E4F1F3] px-6 py-16 lg:px-20 lg:py-28">
        <div className="mx-auto max-w-[1371px] rounded-[10px] bg-white p-8 shadow-lg lg:p-16">
          <h2 className="text-center font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold text-black lg:text-[64px]">
            Content &amp; Video use cases
          </h2>
          <p className="mx-auto mt-4 max-w-[800px] text-center font-['Montserrat',sans-serif] text-[16px] font-medium leading-[28px] text-black">
            Every article, every image, every update. Generated and published
            automatically by A47 Media&apos;s engine. No editors. No manual
            work.
          </p>

          <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-3">
            {[
              {
                title: 'Webinar to full content pack',
                desc: '12 editors replaced by Corecast + Canvas + Resonance. Output up 5x. Headcount down 75%.',
              },
              {
                title: 'Keynote to multi-channel campaign',
                desc: 'Canvas generates branded video from published articles. Zero to 10+ videos per day.',
              },
              {
                title: 'Blog to video/audio series',
                desc: 'Canvas generates podcast episodes from articles and interviews using AI voice matching through Imprint.',
              },
            ].map((uc) => (
              <div
                key={uc.title}
                className="rounded-[10px] bg-[#FAFAFC] p-6"
              >
                {/* Icon placeholder */}
                <div className="mb-4 h-10 w-10 rounded-lg bg-[#D5BAFF]" />
                <h3 className="font-['Montserrat',sans-serif] text-[16px] font-bold text-black">
                  {uc.title}
                </h3>
                <p className="mt-2 font-['Montserrat',sans-serif] text-[14px] text-[#4E5068]">
                  {uc.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Section 6: CTA ── */}
      <section className="relative overflow-hidden bg-[#D5BAFF] px-6 py-16 lg:px-20 lg:py-28">
        {/* Grid overlay */}
        <div
          className="pointer-events-none absolute inset-0 opacity-10"
          style={{
            backgroundImage:
              'linear-gradient(to right, #12122E 1px, transparent 1px), linear-gradient(to bottom, #12122E 1px, transparent 1px)',
            backgroundSize: '60px 60px',
          }}
        />

        <div className="relative mx-auto flex max-w-[900px] flex-col items-center gap-6 text-center">
          <span className="inline-block rounded-[20px] bg-[#12122E] px-6 py-2 font-['Montserrat',sans-serif] text-[14px] font-bold text-white">
            Get Started
          </span>

          <h2 className="inline bg-white px-4 py-2 font-['Saira_Semi_Condensed',sans-serif] text-[36px] font-bold text-black lg:text-[64px]">
            See Content &amp; Video in action
          </h2>

          <p className="inline bg-white px-4 py-1 font-['Montserrat',sans-serif] text-[16px] font-medium text-black">
            Bring a URL or a brief. We&apos;ll show you what comes out. In your
            voice, in every format.
          </p>

          <Link
            href="/contact"
            className="mt-4 inline-block rounded-[8px] bg-[#FF3C51] px-[80px] py-[12px] font-['Montserrat',sans-serif] text-[18px] font-bold text-white shadow-md transition hover:opacity-90"
          >
            Get a Demo
          </Link>
        </div>
      </section>
    </div>
  )
}
