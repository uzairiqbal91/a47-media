import type { Metadata } from 'next'
import {
  Container,
  Section,
  PrimaryCTA,
  SectionHeading,
  Prose,
  SlopeChart,
  AssetExplosion,
  EngagementTimeline,
  PullQuote,
  FinalCTA,
} from '@/components/marketing/editorial'

export const metadata: Metadata = {
  title: 'News & Publishing: A newsroom that scales without hiring',
  description:
    'A47 runs the production layer of your newsroom, monitoring, verifying, writing, producing, and publishing, so your editors focus on the work AI can’t do.',
  alternates: { canonical: '/solutions/news-publishing' },
}

const A47_RUNS = [
  {
    title: 'Monitoring & verification',
    body: 'Pulse + Verify reduce fact-check time on routine stories from hours to minutes.',
  },
  {
    title: 'Production',
    body: 'Every original story your reporters file, packaged into every format your masthead ships in. One filing produces seven outputs.',
  },
  {
    title: 'House style enforcement',
    body: 'Editorial guarantees consistency across every byline, every desk, every channel.',
  },
  {
    title: 'Distribution',
    body: 'CMS, newsletter, push, social, syndication. Correctly formatted everywhere, no manual reformatting.',
  },
]

export default function NewsPublishingPage() {
  return (
    <>
      {/* HERO */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="News & Publishing" as="h1">
              A newsroom that scales
              <br />
              without hiring.
            </SectionHeading>
            <Prose size="lg" className="max-w-3xl">
              <p>
                A47 runs the production layer of your newsroom, monitoring,
                verifying, writing, applying your editorial, producing, and
                publishing, so your editorial team focuses on the work AI
                can&rsquo;t do: judgment, sources, and original reporting.
              </p>
            </Prose>
            <div>
              <PrimaryCTA size="lg">Book a pilot</PrimaryCTA>
            </div>
          </div>
        </Container>
      </Section>

      {/* SECTION 1 — PROBLEM */}
      <Section spacing="lg" className="border-b border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1fr_1.1fr] lg:items-start lg:gap-16">
            <div className="flex flex-col gap-6">
              <SectionHeading as="h2">
                Your audience doubled. Your newsroom halved.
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
                    another 3,000+ jobs in 2025
                  </a>
                  . Abu Dhabi&rsquo;s The National{' '}
                  <a
                    href="https://www.semafor.com/article/01/31/2025/abu-dhabis-the-national-newspaper-cuts-jobs-in-restructuring"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    cut 28 journalists in January 2025
                  </a>
                  , its biggest round ever. Audience demand grew across every
                  platform, web, push, newsletter, six social channels, two
                  podcast feeds. The bridge between the two used to be agencies,
                  freelancers, and overworked staffers. None of it scales. None
                  of it survives the next cycle.
                </p>
                <p>
                  The publishers who get out of this trap are the ones who stop
                  hiring for the work AI should be doing, and reinvest the
                  savings in original reporting, investigations, and editorial
                  judgment.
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

      {/* SECTION 2 — WHAT A47 RUNS */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">
              Production. Not editorial.
            </SectionHeading>
            <AssetExplosion
              sourceLabel="1 filing"
              sourceSub="one verified story"
              count={7}
              items={[
                'Article',
                'Vertical video',
                'Podcast',
                'Carousel',
                'Newsletter',
                'Alert',
                'Long read',
              ]}
              countLabel="formats, ready to publish"
              columns={4}
            />
            <ul className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule sm:grid-cols-2">
              {A47_RUNS.map((item) => (
                <li
                  key={item.title}
                  className="flex flex-col gap-3 bg-editorial-bg p-8"
                >
                  <h3 className="font-editorial-serif text-2xl text-editorial-ink">
                    {item.title}
                  </h3>
                  <p className="font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/85">
                    {item.body}
                  </p>
                </li>
              ))}
            </ul>
            <PullQuote attribution="What A47 doesn’t do">
              Original reporting, source relationships, scoops, judgment. That
              stays with your newsroom. We multiply your team&rsquo;s leverage;
              we don&rsquo;t replace your team.
            </PullQuote>
          </div>
        </Container>
      </Section>

      {/* SECTION 3 — TYPICAL ENGAGEMENT */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container size="wide">
          <div className="flex flex-col gap-12">
            <SectionHeading as="h2">
              Annual paid engagement, sized to your masthead.
            </SectionHeading>
            <Prose>
              <p>
                Volume, languages, and integrations are scoped to your masthead,
                benchmarked against agency cost, not SaaS. Onboarding runs four
                weeks: source mapping, Editorial training, CMS integration, editor
                calibration. We embed with your newsroom team weekly. Your editor
                controls the rules. We ship under your masthead.
              </p>
            </Prose>
            <EngagementTimeline
              steps={[
                {
                  label: 'Week 1',
                  title: 'Source mapping',
                  body: 'Pulse connected to your sources, RSS feeds, social, custom feeds.',
                },
                {
                  label: 'Week 2',
                  title: 'Editorial trained',
                  body: 'Archive, stylebook, 5–10 reference reporters ingested. Editorial built and tested.',
                },
                {
                  label: 'Week 3',
                  title: 'Production setup',
                  body: 'Studio templates configured. Pilot stories produced. Guardrails set.',
                },
                {
                  label: 'Week 4',
                  title: 'Press live',
                  body: 'CMS and channels connected. First fully-automated stories ship under your masthead.',
                },
              ]}
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 4 — IN PILOT WITH */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">
              Active engagements across MENA, South Asia, and the UK.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Active engagements include a top-3 GCC newsroom, the leading
                English-language daily in South Asia, and a major UK tabloid
                group. References available under NDA.
              </p>
            </Prose>
            {/* Stats callout. Same warm-callout chrome as PullQuote (§6.6),
                but stats in heavier weight, no attribution, italic editorial
                close. Holds the proof slot until A47 secures a publisher
                testimonial — see Customer Copy Update Brief, Update 4. */}
            <figure className="border-t-2 border-editorial-ink bg-editorial-callout px-8 py-10 sm:px-12 sm:py-14">
              <p className="font-editorial-serif text-2xl leading-relaxed text-editorial-ink sm:text-[28px] sm:leading-[1.4]">
                <strong className="font-medium tabular-nums">15,000+</strong>{' '}
                stories shipped on a47news.ai.{' '}
                <strong className="font-medium tabular-nums">0.1%</strong>{' '}
                manual correction across{' '}
                <strong className="font-medium tabular-nums">400+</strong>{' '}
                sources monitored.
              </p>
              <p className="mt-5 font-editorial-serif text-xl italic leading-snug text-editorial-muted sm:text-2xl">
                We bet our own newsroom on it.
              </p>
            </figure>
          </div>
        </Container>
      </Section>

      <FinalCTA
        heading="See what A47 ships under your masthead."
        body={
          <p>
            Send three URLs from your newsroom. Inside 48 hours we come back
            with the same stories, verified, written in your editorial voice,
            produced as video, podcast, article, and carousel. The output is
            the pitch.
          </p>
        }
      />
    </>
  )
}
