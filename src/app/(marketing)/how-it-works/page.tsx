import type { Metadata } from 'next'
import {
  Container,
  Section,
  PrimaryCTA,
  ArrowLink,
  SectionHeading,
  SixAgentGrid,
  WorkflowDiagram,
  EngagementTimeline,
  Prose,
  CAL_BOOKING_URL,
  AGENT_MEDIA_BASE,
} from '@/components/marketing/editorial'
import { LoopingVideo } from '@/components/marketing/LoopingVideo'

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
              <span className="text-editorial-ink/55">Yours.</span>
            </h1>
            <Prose size="lg" className="max-w-3xl">
              <p>
                A47 runs as six AI agents working in sequence, Pulse, Verify,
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

      {/* SECTION 1 — THE FLOW */}
      <Section spacing="lg" className="border-b border-editorial-rule bg-editorial-callout">
        <Container size="wide">
          <div className="flex flex-col gap-12">
            <SectionHeading eyebrow="The flow">
              From source to published, in sequence.
            </SectionHeading>
            {/* Desktop: the six-agent pipeline animation (rendered with Remotion). */}
            <figure className="hidden flex-col gap-4 sm:flex">
              <div className="overflow-hidden rounded-sm border border-editorial-rule">
                <LoopingVideo
                  src={`${AGENT_MEDIA_BASE}/six-agent-pipeline.mp4`}
                  poster={`${AGENT_MEDIA_BASE}/six-agent-pipeline-poster.jpg`}
                  className="aspect-[160/54]"
                />
              </div>
              <figcaption className="font-editorial-sans text-sm italic leading-relaxed text-editorial-muted">
                One signal flows through all six agents: source to verified, written,
                in your voice, every format, published. Median time on a47news.ai:
                12 minutes.
              </figcaption>
            </figure>
            {/* Mobile: the responsive text flow (the animation is too wide to read on a phone). */}
            <div className="sm:hidden">
              <WorkflowDiagram caption="Median time from source to a published story on a47news.ai: 12 minutes." />
            </div>
          </div>
        </Container>
      </Section>

      {/* SECTION 2 — SIX AGENTS */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="The six agents">
              Each does one job. Together they replace the operation.
            </SectionHeading>
            <SixAgentGrid />
          </div>
        </Container>
      </Section>

      {/* SECTION 3 — WHY AGENTS */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="Service, not software">
              You don&rsquo;t manage A47. A47 manages itself.
            </SectionHeading>
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-16">
              <Prose>
                <p>
                  The fastest way to lose time on a tool is to manage it. A47
                  isn&rsquo;t a dashboard you log into. It&rsquo;s a service
                  that runs against your sources, your editorial, and your
                  channels. Your team sees the output. We handle everything
                  underneath.
                </p>
              </Prose>
              <Prose>
                <p>
                  If you want oversight, you have it: every story can route
                  through your editor&rsquo;s queue before publication. If you
                  don&rsquo;t, it doesn&rsquo;t. A47 ships under your masthead
                  with no human in the loop. Both modes work, side by side,
                  story type by story type.
                </p>
              </Prose>
            </div>
          </div>
        </Container>
      </Section>

      {/* SECTION 4 — COMPOUNDING MOAT */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="The compounding loop">
              The system gets sharper every day you run it.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Every editor edit, every approval, every reject, every reader
                signal feeds back into your Editorial model and the underlying
                review system. After 6 months on A47, the system knows your
                editorial taste better than your own team&rsquo;s onboarding
                documents. After 12 months, it&rsquo;s automatic. We call this
                the compounding loop, and it&rsquo;s the reason switching costs
                grow with every story you ship.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 5 — TYPICAL ENGAGEMENT */}
      <Section spacing="lg">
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
                  body: 'We ingest your archive, stylebook, 5–10 reference reporters. Editorial built and tested.',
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
                From week 5: A47 ships under your editorial control, at the
                cadence you set, against the sources you choose.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 6 — COMMERCIAL MODEL */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Commercial model" as="h2">
              How we structure engagements.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Annual paid engagement, sized to your masthead, volume,
                languages, integrations. We benchmark against agency cost, not
                SaaS. You&rsquo;re hiring a team of agents to ship under your
                masthead, not licensing seats for your team to manage.
              </p>
            </Prose>
            <div className="flex items-center gap-6">
              <PrimaryCTA href={CAL_BOOKING_URL}>Want specifics? Book a 30-min call</PrimaryCTA>
              <ArrowLink href="/customers">See who&rsquo;s using A47</ArrowLink>
            </div>
          </div>
        </Container>
      </Section>
    </>
  )
}
