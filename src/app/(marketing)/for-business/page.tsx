import type { Metadata } from 'next'
import Link from 'next/link'
import Image from 'next/image'
import {
  Container,
  Section,
  PrimaryCTA,
  ArrowLink,
  LogoStrip,
  ThreeStatBlock,
  ThreeColumnVS,
  SignalPipeline,
  CostPerStoryChart,
  SlopeChart,
  HeadcountCompare,
  Prose,
  SectionHeading,
  FinalCTA,
  AGENT_MEDIA_BASE,
  NAMED_PARTNERS,
  SOLUTIONS,
} from '@/components/marketing/editorial'
import { CountUp } from '@/components/marketing/motion'
import { HeroSignal } from '@/components/marketing/HeroSignal'
import { SourceTicker } from '@/components/marketing/SourceTicker'
import { LiveNewsroom } from '@/components/marketing/LiveNewsroom'
import { YouTubeEmbed } from '@/components/marketing/YouTubeEmbed'

export const metadata: Metadata = {
  // absolute: this page now sits under the (marketing) title template, which would add a second "| A47 Media".
  title: { absolute: 'A47 Media: The agentic newsroom for digital publishers' },
  description:
    'A47 runs your newsroom on a team of six AI agents. Source to verified, on-brand, multi-format story at $0.20 each, with no editors in the loop. See how it works.',
  alternates: { canonical: '/for-business' },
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
      <Section spacing="lg" className="overflow-hidden border-b border-editorial-rule">
        <Container size="wide">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
            {/* Headline + subhead + CTAs */}
            <div className="flex flex-col gap-8 lg:order-1">
              <h1 className="font-editorial-serif text-[44px] font-medium leading-[1.02] tracking-[-0.02em] text-editorial-ink sm:text-[60px] md:text-[72px] lg:text-[78px]">
                The agentic
                <br />
                newsroom for
                <br />
                <span className="text-editorial-rust">digital publishers.</span>
              </h1>
              <Prose size="lg">
                <p>
                  A47 runs your content operation on a team of six AI agents:
                  monitoring, verifying, writing in your voice, producing every
                  format, and publishing everywhere. An agency relationship with a
                  software cost structure. The output of a 50-person newsroom, at
                  the headcount of two.
                </p>
              </Prose>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6">
                <PrimaryCTA size="lg">Book a pilot</PrimaryCTA>
                <ArrowLink href="#live-newsroom">See it run live</ArrowLink>
              </div>
            </div>
            {/* Live signal panel */}
            <div className="lg:order-2">
              <HeroSignal />
            </div>
          </div>
        </Container>
      </Section>

      {/* CUSTOMER PROOF BAND */}
      <Section spacing="md" className="border-b border-editorial-rule">
        <Container size="wide">
          <div className="flex flex-col gap-8">
            <LogoStrip partners={NAMED_PARTNERS} />
            <p className="mx-auto max-w-3xl text-center font-editorial-sans text-[15px] leading-relaxed text-editorial-muted">
              Plus active engagements with a top-3 GCC newsroom, the leading
              English-language daily in South Asia, a major UK tabloid group, and
              a leading financial intelligence platform.
            </p>
          </div>
        </Container>
      </Section>

      {/* THE PROBLEM */}
      <Section spacing="lg" callout className="border-b border-editorial-rule">
        <Container>
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1fr_1.05fr] lg:items-center lg:gap-16">
            <div className="flex flex-col gap-8">
              <SectionHeading eyebrow="The problem">
                Newsrooms are shrinking. The audience isn&rsquo;t.
              </SectionHeading>
              <div className="grid grid-cols-2 gap-6">
                <Figure value={26} suffix="%" label="of U.S. newsroom jobs gone, 2008 to 2020" />
                <Figure value={3000} suffix="+" label="more journalism jobs cut in 2025 alone" />
              </div>
              <Prose>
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

      {/* THE PIPELINE (centerpiece) */}
      <Section spacing="md" className="border-b border-editorial-rule">
        <Container size="wide">
          <SourceTicker />
        </Container>
      </Section>
      <Section spacing="sm">
        <Container size="wide">
          <div className="mb-2 max-w-2xl">
            <Prose>
              <p>
                We embed six AI agents into your newsroom. You hand us your sources
                and your editorial guidelines; we ship finished, verified stories
                under your masthead from week one. You review outcomes, never
                process.
              </p>
            </Prose>
          </div>
          <SignalPipeline />
        </Container>
      </Section>

      {/* THE ECONOMICS */}
      <Section spacing="lg" callout className="border-y border-editorial-rule">
        <Container>
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:gap-16">
            <div className="flex flex-col gap-6">
              <SectionHeading eyebrow="The economics">
                $0.20 a story.
                <br />
                Up to{' '}
                <span className="text-editorial-rust">
                  <CountUp value={5000} suffix="x" /> cheaper.
                </span>
              </SectionHeading>
              <Prose>
                <p>
                  The same verified, multi-format story costs a traditional
                  newsroom hundreds to well over a thousand dollars in editorial
                  labour. We produce it for twenty cents. That gap is the business.
                </p>
              </Prose>
            </div>
            <div className="rounded-sm border border-editorial-rule bg-editorial-bg p-6 sm:p-8">
              <CostPerStoryChart />
            </div>
          </div>
        </Container>
      </Section>

      {/* LIVE PROOF */}
      <Section id="live-newsroom" spacing="lg" className="scroll-mt-24 border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-12">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-[1fr_1fr] lg:gap-16">
              <SectionHeading>We bet our own newsroom on it.</SectionHeading>
              <Prose>
                <p>
                  a47news.ai is a working publication operated entirely by A47.
                  Every story, every image, every alert produced and shipped
                  without human intervention. We run it the same way we&rsquo;d run
                  yours.
                </p>
              </Prose>
            </div>
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1.3fr_1fr] lg:items-start lg:gap-12">
              <LiveNewsroom showVerified />
              <div className="flex flex-col gap-6">
                <YouTubeEmbed id="GQ0YxdEW2C4" title="A47 in 90 seconds" />
                <p className="font-editorial-sans text-sm italic text-editorial-muted">
                  A47, end to end, in 90 seconds.
                </p>
              </div>
            </div>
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
                  label: 'median signal-to-published · 0.1% manual correction rate',
                },
              ]}
            />
          </div>
        </Container>
      </Section>

      {/* THE HEADCOUNT THESIS */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading>
              The output of a 50-person newsroom. The headcount of two.
            </SectionHeading>
            <HeadcountCompare />
          </div>
        </Container>
      </Section>

      {/* WHO WE WORK WITH */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading>Built for publishers. Used by publishers.</SectionHeading>
            <ul className="flex flex-col divide-y divide-editorial-rule border-y border-editorial-rule">
              {SOLUTIONS.map((sol) => (
                <li key={sol.slug} className="py-8">
                  <Link
                    href={`/solutions/${sol.slug}`}
                    className="group grid grid-cols-1 gap-3 lg:grid-cols-[240px_1fr_auto] lg:items-baseline lg:gap-10"
                  >
                    <h3 className="font-editorial-serif text-2xl text-editorial-ink transition-colors group-hover:text-editorial-rust">
                      {sol.name}
                    </h3>
                    <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/80">
                      {sol.blurb}
                    </p>
                    <span className="inline-flex items-center gap-1.5 font-editorial-sans text-sm font-medium text-editorial-rust opacity-0 transition-opacity group-hover:opacity-100 lg:justify-end">
                      Read more &rarr;
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </Section>

      {/* WHY A47 */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading>Faster than your agency. Sharper than your stack.</SectionHeading>
            <ThreeColumnVS
              columns={[
                {
                  label: 'vs. Agencies',
                  title: 'Same output. A fraction of the cost.',
                  body: 'Same on-brand output, 10x faster turnaround. Six AI agents, one engagement, one masthead.',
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

      {/* TEAM */}
      <Section spacing="md" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading as="h2">Built by operators who ran content at scale.</SectionHeading>
            <Prose size="lg">
              <p>
                A47 is built by Ali Rizvi, who scaled a PE-backed digital newsroom
                to 200 staff before this, and Andre Teow, who scaled India&rsquo;s
                #2 short-video platform to 30M users in under two years. Engineering
                runs from Kuala Lumpur.
              </p>
            </Prose>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:gap-8">
              {[
                { name: 'Ali Rizvi', role: 'Co-founder & CEO · Dubai', img: `${AGENT_MEDIA_BASE}/ali.jpg` },
                { name: 'Andre Teow', role: 'Co-founder & CPO · Kuala Lumpur', img: `${AGENT_MEDIA_BASE}/andre.jpg` },
              ].map((f) => (
                <figure key={f.name} className="flex flex-col gap-3">
                  <div className="relative aspect-[4/5] w-full overflow-hidden rounded-sm border border-editorial-rule bg-editorial-callout">
                    <Image
                      src={f.img}
                      alt={f.name}
                      fill
                      sizes="(max-width: 640px) 100vw, 50vw"
                      className="object-cover"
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

      {/* FINAL CTA */}
      <FinalCTA
        heading={<>See A47 run a story for you.</>}
        body={
          <p>
            Send three URLs from your masthead. Inside 48 hours we come back with
            the same stories, verified across multiple sources, written in your
            editorial voice, produced as video, podcast, article, and carousel. No
            deck. No discovery call. The output is the pitch.
          </p>
        }
      />
    </>
  )
}

// Big animated stat figure used in the problem section.
function Figure({ value, suffix, label }: { value: number; suffix: string; label: string }) {
  return (
    <div className="flex flex-col gap-2 border-t border-editorial-rule pt-4">
      <span className="font-editorial-serif text-5xl font-medium leading-none text-editorial-rust tabular-nums sm:text-6xl">
        <CountUp value={value} suffix={suffix} />
      </span>
      <span className="font-editorial-sans text-sm leading-snug text-editorial-muted">{label}</span>
    </div>
  )
}
