import type { Metadata } from 'next'
import Link from 'next/link'
import {
  Container,
  Section,
  PrimaryCTA,
  ArrowLink,
  Eyebrow,
  LogoStrip,
  ThreeStatBlock,
  ThreeColumnVS,
  SixAgentGrid,
  CostPerStoryChart,
  SlopeChart,
  Prose,
  SectionHeading,
  FinalCTA,
  AGENT_MEDIA_BASE,
  NAMED_PARTNERS,
  SOLUTIONS,
} from '@/components/marketing/editorial'
import { HeroLoop } from '@/components/marketing/HeroLoop'
import { LiveNewsroom } from '@/components/marketing/LiveNewsroom'
import { YouTubeEmbed } from '@/components/marketing/YouTubeEmbed'

export const metadata: Metadata = {
  title: 'A47 Media: An AI-native service agency for publishers',
  description:
    "We run your newsroom's content operations on a team of six AI agents. Verified, on-brand, every format, every channel. Book a pilot.",
  alternates: { canonical: '/' },
}

const orgSchema = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'A47 Media',
  url: 'https://a47media.com',
  logo: 'https://a47media.com/marketing/og/default.png',
  sameAs: ['https://a47news.ai'],
  address: {
    '@type': 'PostalAddress',
    streetAddress: 'Building 3, Dubai Media City',
    addressLocality: 'Dubai',
    addressCountry: 'AE',
  },
  founder: [
    { '@type': 'Person', name: 'Ali Rizvi' },
    { '@type': 'Person', name: 'Andre Teow' },
  ],
}

export default function HomePage() {
  return (
    <>
      <script
        type="application/ld+json"
        // eslint-disable-next-line react/no-danger
        dangerouslySetInnerHTML={{ __html: JSON.stringify(orgSchema) }}
      />

      {/* HERO */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container size="wide">
          {/* Mobile order: headline → subhead → animation → CTAs (loop above the
              CTA). Desktop: text left (rows 1-2), animation right, centered. */}
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-10">
            {/* Headline + subhead */}
            <div className="flex flex-col gap-10 lg:col-span-7 lg:col-start-1 lg:row-start-1">
              <h1 className="font-editorial-serif text-[44px] font-medium leading-[1.05] tracking-[-0.02em] text-editorial-ink sm:text-[64px] md:text-[80px] lg:text-[80px]">
                An AI-native
                <br />
                service agency
                <br />
                <span className="text-editorial-ink/55">for publishers.</span>
              </h1>
              <Prose size="lg" className="max-w-2xl">
                <p>
                  We run your newsroom&rsquo;s content operations on a team of six AI
                  agents, monitoring, verifying, writing, applying your editorial,
                  producing every format, and publishing everywhere. The output of a
                  50-person newsroom. The headcount of two.
                </p>
              </Prose>
            </div>
            {/* Looping explainer animation, aligned with the headline */}
            <div className="lg:col-span-5 lg:col-start-8 lg:row-start-1 lg:row-span-2 lg:self-center">
              <HeroLoop />
            </div>
            {/* CTAs — below the loop on mobile, below the headline on desktop */}
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6 lg:col-span-7 lg:col-start-1 lg:row-start-2">
              <PrimaryCTA size="lg">Book a pilot</PrimaryCTA>
              <ArrowLink href="#live-newsroom">See it run live</ArrowLink>
            </div>
          </div>
        </Container>
      </Section>

      {/* SECTION 0.5 — INLINE DEMO */}
      <Section spacing="md" className="border-b border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col items-center gap-6">
            <YouTubeEmbed
              id="GQ0YxdEW2C4"
              title="A47 in 90 seconds"
              className="max-w-3xl"
            />
            <p className="font-editorial-sans text-sm italic text-editorial-muted">
              A47, end to end, in 90 seconds.
            </p>
          </div>
        </Container>
      </Section>

      {/* SECTION 1 — PROOF STRIP */}
      <Section spacing="md">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <LogoStrip partners={NAMED_PARTNERS} />
            <p className="mx-auto max-w-3xl text-center font-editorial-sans text-[15px] leading-relaxed text-editorial-muted">
              Plus active engagements with a top-3 GCC newsroom, the leading
              English-language daily in South Asia, a major UK tabloid group, and
              a leading financial intelligence platform.
            </p>
          </div>
        </Container>
      </Section>

      {/* SECTION 2 — THE PROBLEM */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1fr_1.1fr] lg:items-start lg:gap-16">
            <div className="flex flex-col gap-6">
              <SectionHeading eyebrow="The problem">
                Newsrooms are shrinking. The audience isn&rsquo;t.
              </SectionHeading>
              <Prose>
                <p>
                  U.S. newsroom employment fell{' '}
                  <a
                    href="https://www.pewresearch.org/short-reads/2021/07/13/u-s-newsroom-employment-has-fallen-26-since-2008/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    26% between 2008 and 2020
                  </a>
                  . UK and US journalism shed{' '}
                  <a
                    href="https://pressgazette.co.uk/publishers/journalism-job-cuts-2025-tracked/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    another 3,000+ jobs in 2025 alone
                  </a>
                  . Abu Dhabi&rsquo;s The National{' '}
                  <a
                    href="https://www.semafor.com/article/01/31/2025/abu-dhabis-the-national-newspaper-cuts-jobs-in-restructuring"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    cut 28 journalists in a single round in January 2025
                  </a>{' '}
                 , the biggest in the paper&rsquo;s history.
                </p>
                <p>
                  The publishers who survive the next decade aren&rsquo;t the ones
                  who hire faster. They&rsquo;re the ones who stop hiring for the
                  work AI should be doing.
                </p>
              </Prose>
            </div>
            <SlopeChart
              startLabel="2008"
              endLabel="2020"
              format={(n) => `${n}k`}
              series={[
                { name: 'All news industries', start: 114, end: 85 },
                { name: 'Newspapers', start: 71, end: 31, primary: true },
              ]}
              caption="U.S. newsroom employment, thousands of journalists. Source: Pew Research Center, July 2021."
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 3 — WHAT WE DO */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading>
              We don&rsquo;t sell software. We run your content operation.
            </SectionHeading>
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-16">
              <Prose>
                <p>
                  A47 is an AI-native service agency for publishers. We embed a
                  team of six AI agents into your newsroom, monitoring sources,
                  verifying every claim, writing in your voice, producing every
                  format, and publishing everywhere your audience lives. You get
                  the output of a 50-person newsroom for the cost of a senior
                  editor.
                </p>
              </Prose>
              <Prose>
                <p>
                  It&rsquo;s an agency relationship with a software cost
                  structure. We sign an annual engagement, set up the system on
                  your sources and your editorial, and ship content under your
                  masthead from week one.{' '}
                  <a
                    href="https://fortune.com/2026/04/21/services-are-the-new-software-sequoia-venture-capital-julien-bek-ai-native-eye-on-ai/"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Per Sequoia: services are the new software.
                  </a>{' '}
                  We&rsquo;re built that way from day one.
                </p>
              </Prose>
            </div>
          </div>
        </Container>
      </Section>

      {/* SECTION 4 — THE SIX AGENTS */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading>
              Six agents. One newsroom. Yours.
            </SectionHeading>
            <SixAgentGrid />
          </div>
        </Container>
      </Section>

      {/* SECTION 5 — LIVE PROOF */}
      <Section id="live-newsroom" spacing="lg" className="scroll-mt-24 border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-12">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1fr] lg:gap-16">
              <SectionHeading>
                We bet our own newsroom on it.
              </SectionHeading>
              <Prose>
                <p>
                  a47news.ai is a working publication operated entirely by A47.
                  Every story, every image, every alert produced and shipped
                  without human intervention. We run it the same way we&rsquo;d
                  run yours.
                </p>
              </Prose>
            </div>
            <LiveNewsroom />
            <ThreeStatBlock
              stats={[
                { value: '15,000+', label: 'stories shipped from a47news.ai' },
                {
                  value: '400+',
                  label:
                    'sources monitored, including The New York Post, Al Jazeera, BBC News, Financial Times, Bloomberg',
                },
                {
                  value: '12 min',
                  label:
                    'median signal-to-published · 0.1% manual correction rate',
                },
              ]}
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 5.5 — THE ECONOMICS */}
      <Section spacing="lg">
        <Container>
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:gap-16">
            <div className="flex flex-col gap-6">
              <SectionHeading>
                $0.20 a story. 400× to 5,000× cheaper.
              </SectionHeading>
              <Prose>
                <p>
                  The same verified, multi-format story costs a traditional
                  newsroom hundreds to well over a thousand dollars in editorial
                  labour. We produce it for twenty cents. That gap is the business.
                </p>
              </Prose>
            </div>
            <div className="rounded-sm border border-editorial-rule bg-editorial-callout p-6 sm:p-8">
              <CostPerStoryChart />
            </div>
          </div>
        </Container>
      </Section>

      {/* SECTION 6 — WHO WE WORK WITH */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading>
              Built for publishers. Used by publishers.
            </SectionHeading>
            <Prose>
              <p>We work with three kinds of media operator:</p>
            </Prose>
            <ul className="flex flex-col divide-y divide-editorial-rule border-y border-editorial-rule">
              {SOLUTIONS.map((sol) => (
                <li key={sol.slug} className="py-8">
                  <Link
                    href={`/solutions/${sol.slug}`}
                    className="group grid grid-cols-1 gap-3 lg:grid-cols-[220px_1fr_auto] lg:items-baseline lg:gap-10"
                  >
                    <h3 className="font-editorial-serif text-2xl text-editorial-ink">
                      {sol.name}
                    </h3>
                    <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/80">
                      {sol.blurb}
                    </p>
                    <span className="inline-flex items-center gap-1.5 font-editorial-sans text-sm font-medium text-editorial-rust opacity-0 transition-opacity group-hover:opacity-100 lg:justify-end">
                      Read more →
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </Section>

      {/* SECTION 7 — WHY A47 */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading>
              Faster than your agency. Sharper than your stack.
            </SectionHeading>
            <ThreeColumnVS
              columns={[
                {
                  label: 'vs. Agencies',
                  title: 'Same output. A fraction of the cost.',
                  body: 'Same on-brand output. 10× faster turnaround. Six AI agents, one engagement, one masthead.',
                },
                {
                  label: 'vs. SaaS tools',
                  title: 'A service that ships.',
                  body: 'You don’t get another tool to manage. You get a service that ships. The agents sit underneath. You only see the output.',
                },
                {
                  label: 'vs. In-house',
                  title: 'We replace the work, not the team.',
                  body: 'We don’t replace your editors. We replace the work that exhausts them. Your team curates and judges. Our agents produce.',
                },
              ]}
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 8 — TEAM */}
      <Section spacing="md" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <Eyebrow>Built by operators</Eyebrow>
            <h2 className="font-editorial-serif text-3xl leading-tight text-editorial-ink sm:text-[40px]">
              Built by operators who ran content at scale.
            </h2>
            <Prose size="lg">
              <p>
                A47 is built by Ali Rizvi, operator of a digital-first media
                company before A47, ex-Alibaba, and ex-VEON, and Andre Teow,
                who scaled India&rsquo;s #2 short-video platform to 30M users in
                under two years and ran an AI product studio before this.
                Engineering runs from Kuala Lumpur.
              </p>
            </Prose>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:gap-8">
              {[
                { name: 'Ali Rizvi', role: 'Co-founder · Dubai', img: `${AGENT_MEDIA_BASE}/ali.jpg` },
                { name: 'Andre Teow', role: 'Co-founder · Kuala Lumpur', img: `${AGENT_MEDIA_BASE}/andre.jpg` },
              ].map((f) => (
                <figure key={f.name} className="flex flex-col gap-3">
                  <div className="overflow-hidden rounded-sm border border-editorial-rule bg-editorial-callout">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={f.img}
                      alt={f.name}
                      className="aspect-[4/5] w-full object-cover"
                      loading="lazy"
                      decoding="async"
                    />
                  </div>
                  <figcaption className="flex flex-col">
                    <span className="font-editorial-serif text-xl text-editorial-ink">{f.name}</span>
                    <span className="font-editorial-sans text-sm text-editorial-muted">{f.role}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
            <ArrowLink href="/company">Meet the team</ArrowLink>
          </div>
        </Container>
      </Section>

      {/* SECTION 9 — FINAL CTA */}
      <FinalCTA
        heading={<>See A47 run a story for you.</>}
        body={
          <p>
            Send three URLs from your masthead. Inside 48 hours we come back with
            the same stories, verified across multiple sources, written in your
            editorial voice, produced as video, podcast, article, and carousel.
            No deck. No discovery call. The output is the pitch.
          </p>
        }
      />
    </>
  )
}
