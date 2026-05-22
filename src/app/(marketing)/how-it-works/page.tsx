import type { Metadata } from 'next'
import {
  Container,
  Section,
  PrimaryCTA,
  ArrowLink,
  SectionHeading,
  SixAgentGrid,
  SignalPipeline,
  CompoundingBars,
  EngagementTimeline,
  ThreeStatBlock,
  Prose,
  CAL_BOOKING_URL,
} from '@/components/marketing/editorial'

export const metadata: Metadata = {
  title: "How A47 works: Six agents that run your newsroom's content operation",
  description:
    'Pulse, Verify, Canvas, Editorial, Studio, Press. Six AI agents working in sequence to monitor, verify, write, brand, produce, and publish, under your masthead.',
  alternates: { canonical: '/how-it-works' },
}

export default function HowItWorksPage() {
  return (
    <>
      {/* HERO */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-10">
            <h1 className="font-editorial-serif text-[44px] font-medium leading-[1.05] tracking-[-0.02em] text-editorial-ink sm:text-[64px] md:text-[80px]">
              Six agents.
              <br />
              One newsroom.
              <br />
              <span className="text-editorial-rust">Yours.</span>
            </h1>
            <Prose size="lg" className="max-w-3xl">
              <p>
                A47 runs as six AI agents working in sequence: Pulse, Verify,
                Canvas, Editorial, Studio, Press. Each does one job. Together they
                replace the entire content operation.
              </p>
            </Prose>
            <div>
              <PrimaryCTA size="lg">Book a pilot</PrimaryCTA>
            </div>
          </div>
        </Container>
      </Section>

      {/* PROOF METRICS */}
      <Section spacing="md" className="border-b border-editorial-rule bg-editorial-callout">
        <Container>
          <ThreeStatBlock
            stats={[
              { value: '12 min', label: 'median signal-to-published on a47news.ai' },
              { value: '15,000+', label: 'stories shipped, fully automated' },
              { value: '0.1%', label: 'manual correction rate' },
            ]}
          />
        </Container>
      </Section>

      {/* THE FLOW — the interactive pipeline */}
      <Section spacing="sm" className="border-b border-editorial-rule">
        <Container size="wide">
          <SignalPipeline />
        </Container>
      </Section>

      {/* EXPLORE EACH AGENT */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading>
              Each does one job. Together they replace the operation.
            </SectionHeading>
            <SixAgentGrid />
          </div>
        </Container>
      </Section>

      {/* YOU DON'T MANAGE IT */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading>
              You don&rsquo;t manage A47. A47 manages itself.
            </SectionHeading>
            <Prose size="lg">
              <p>
                A47 isn&rsquo;t a dashboard you log into. It&rsquo;s a service that
                runs against your sources, your editorial, and your channels. Your
                team sees the output. We handle everything underneath.
              </p>
            </Prose>
            <div className="grid grid-cols-1 divide-y divide-editorial-rule border-y border-editorial-rule sm:grid-cols-2 sm:divide-x sm:divide-y-0">
              <div className="flex flex-col gap-2 py-6 sm:pr-10">
                <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.16em] text-editorial-rust">
                  Reviewed
                </p>
                <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/85">
                  Every story routes through your editor&rsquo;s queue before
                  publication. Full oversight, on the story types you choose.
                </p>
              </div>
              <div className="flex flex-col gap-2 py-6 sm:pl-10">
                <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.16em] text-editorial-rust">
                  Unattended
                </p>
                <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/85">
                  A47 ships under your masthead with no human in the loop. Both
                  modes run side by side, story type by story type.
                </p>
              </div>
            </div>
          </div>
        </Container>
      </Section>

      {/* COMPOUNDING LOOP */}
      <Section spacing="lg" className="border-t border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:gap-16">
            <div className="flex flex-col gap-6">
              <SectionHeading>
                The system gets sharper every day you run it.
              </SectionHeading>
              <Prose>
                <p>
                  Every approval, every edit, every reader signal feeds back into
                  your Editorial model. After six months it knows your editorial
                  taste better than your onboarding docs. After twelve, it&rsquo;s
                  automatic. We call it the compounding loop, and it&rsquo;s why
                  switching costs grow with every story you ship.
                </p>
              </Prose>
            </div>
            <CompoundingBars />
          </div>
        </Container>
      </Section>

      {/* TYPICAL ENGAGEMENT */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container size="wide">
          <div className="flex flex-col gap-12">
            <SectionHeading eyebrow="Typical engagement">
              Week 1 to live, 30 days.
            </SectionHeading>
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
                  body: 'We ingest your archive, stylebook, 5 to 10 reference reporters. Editorial built and tested.',
                },
                {
                  label: 'Week 3',
                  title: 'Production setup',
                  body: 'Studio templates configured. Pilot stories produced and reviewed. Editorial guardrails set.',
                },
                {
                  label: 'Week 4',
                  title: 'Press live',
                  body: 'CMS and channels connected. First fully-automated stories ship under your masthead.',
                },
              ]}
            />
            <Prose>
              <p>
                From week 5: A47 ships under your editorial control, at the cadence
                you set, against the sources you choose.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* COMMERCIAL MODEL */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading as="h2">How we structure engagements.</SectionHeading>
            <Prose size="lg">
              <p>
                Annual paid engagement, sized to your masthead: volume, languages,
                integrations. We benchmark against agency cost, not SaaS. You&rsquo;re
                hiring a team of agents to ship under your masthead, not licensing
                seats for your team to manage.
              </p>
            </Prose>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:gap-6">
              <PrimaryCTA href={CAL_BOOKING_URL}>Book a 30-min call</PrimaryCTA>
              <ArrowLink href="/customers">See who&rsquo;s using A47</ArrowLink>
            </div>
          </div>
        </Container>
      </Section>
    </>
  )
}
