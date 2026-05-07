import type { Metadata } from 'next'
import {
  Container,
  Section,
  AgentPageLayout,
  SectionHeading,
  Prose,
  ThreeStatBlock,
  ArrowLink,
  A47_NEWS_URL,
} from '@/components/marketing/editorial'

export const metadata: Metadata = {
  title: 'Pulse — Media monitoring across 400+ sources',
  description:
    'Pulse continuously scans 400+ sources and ranks every story by relevance to your masthead. Not headlines. Signal.',
  alternates: { canonical: '/how-it-works/pulse' },
}

export default function PulsePage() {
  return (
    <AgentPageLayout
      agentSlug="pulse"
      eyebrow="Pulse · Agent 1 of 6"
      h1={
        <>
          Take the pulse.
          <br />
          Surface the signal.
        </>
      }
      subhead={
        <>
          Pulse continuously scans 400+ sources — wire feeds, RSS, social
          platforms, regulatory databases, competitor pages, custom feeds you
          license — and ranks every story by relevance to your masthead.
        </>
      }
      ctaLabel="See Pulse in action"
      ctaHref={A47_NEWS_URL}
      ctaExternal
    >
      {/* SECTION 1 */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Coverage" as="h2">
              400+ sources, monitored continuously.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Default coverage includes The New York Post, Al Jazeera, BBC
                News, Financial Times, Bloomberg, and 395+ others spanning
                wires, social, regulatory, and trade. Custom coverage: anything
                you can give us a feed for — internal databases, paywalled
                sources you license, regional sources we don&rsquo;t yet cover.
                We add sources for you, weekly.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 2 */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Ranking, not feeding" as="h2">
              What stands out, ranked by what matters to you.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Pulse doesn&rsquo;t return a feed of headlines. It returns the
                small subset of stories that matter to your beat, your region,
                your audience, and your editorial mandate — ranked by relevance
                and trending velocity. Editor sees a focused queue, not a
                firehose.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 3 */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Configurable" as="h2">
              Custom configuration — your editor sets the rules.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Your editor configures the rules — which beats matter, which
                signal types are noise, which sources are credible, which need
                extra scrutiny. Pulse adapts to your masthead, not the other way
                around.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 4 — PIPELINE */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="The pipeline" as="h2">
              Direct pipeline to Verify.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Pulse doesn&rsquo;t just surface stories. It feeds them directly
                into Verify for fact-checking, then to Canvas for writing, then
                through Editorial, Studio, and Press. One ranked source becomes
                a published story across every format in 40 minutes (median, on
                a47news.ai).
              </p>
            </Prose>
            <div>
              <ArrowLink href="/how-it-works/verify">Read about Verify</ArrowLink>
            </div>
          </div>
        </Container>
      </Section>

      {/* STATS */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container size="wide">
          <ThreeStatBlock
            stats={[
              { value: '400+', label: 'sources monitored continuously' },
              { value: '24/7', label: 'ranking against your editorial priorities' },
              { value: '< 1 min', label: 'signal-to-queue, every story' },
            ]}
          />
        </Container>
      </Section>
    </AgentPageLayout>
  )
}
