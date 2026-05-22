import type { Metadata } from 'next'
import {
  Container,
  Section,
  PrimaryCTA,
  SectionHeading,
  Prose,
  LogoStrip,
  LatencyTimeline,
  FinalCTA,
  NAMED_PARTNERS,
} from '@/components/marketing/editorial'

const FINANCIAL_PARTNERS = NAMED_PARTNERS.filter(
  (p) => p.slug === 'daman' || p.slug === 'mena-fintech',
)

export const metadata: Metadata = {
  title: 'Financial & Trade Media: Faster than the wire. Deeper than the desk.',
  description:
    'A47 produces verified market-moving stories in minutes, in your house voice, with the editorial standards your subscribers pay for.',
  alternates: { canonical: '/solutions/financial-trade' },
}

const HOW_A47 = [
  {
    title: 'Verification.',
    body: 'Verify benchmarks every market-moving claim across multiple wire and primary sources before generation. Earnings releases, regulatory filings, central bank statements, parsed and cross-checked, sub-minute.',
  },
  {
    title: 'Production.',
    body: 'Single source, every format your subscribers want: wire-style alert, explainer, daily wrap, terminal-friendly headline, audio briefing, podcast cut, weekly long-read.',
  },
  {
    title: 'House voice.',
    body: 'Your masthead’s stance on monetary policy, on crypto, on geopolitics. Editorial preserves your editorial standpoint across every story, in every language.',
  },
  {
    title: 'Distribution.',
    body: 'CMS, newsletter, push, terminal feeds, partner syndication. Subscribers get the alert in seconds, the explainer in minutes, the wrap by close.',
  },
]

export default function FinancialTradePage() {
  return (
    <>
      {/* HERO */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="Financial & Trade Media" as="h1">
              Faster than the wire.
              <br />
              Deeper than the desk.
            </SectionHeading>
            <Prose size="lg" className="max-w-3xl">
              <p>
                Financial and trade media compete on speed and depth. A47
                produces verified market-moving stories in minutes, in your
                house voice, with the editorial standards your subscribers pay
                for.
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
          <div className="flex flex-col gap-8">
            <SectionHeading as="h2">
              Speed kills depth. Depth kills speed. Pick one.
            </SectionHeading>
            <Prose size="lg">
              <p>
                In financial and trade media, the unit of competition is the
                story-minute. The first publication with the verified take wins.
                The publication with the deepest take wins on the second day.
                Most newsrooms can do one or the other. Almost none can do
                both at scale. That gap is where A47 lives. We compress
                production time without compromising verification rigor.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 1.5 — LATENCY TIMELINE */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">One event. Every format, by the close.</SectionHeading>
            <LatencyTimeline
              steps={[
                { time: 'Seconds', label: 'Verified alert' },
                { time: 'Minutes', label: 'Explainer' },
                { time: 'By close', label: 'Daily wrap' },
                { time: 'Next day', label: 'Deep analysis' },
              ]}
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 2 — HOW */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">
              Verified. Produced. In your voice. Distributed.
            </SectionHeading>
            <ul className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule sm:grid-cols-2">
              {HOW_A47.map((item) => (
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
          </div>
        </Container>
      </Section>

      {/* SECTION 3 — COMPLIANCE */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading as="h2">
              Your guardrails. Our enforcement.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Every story flows through your editorial guardrails. Categories
                you flag (M&amp;A, regulatory enforcement, named individuals)
                automatically route through human review before publication.
                Your compliance team controls the rules. A47 enforces them.
              </p>
              <p>
                Audit trail: every story has a full source-and-decision log.
                Reproducible, exportable, and admissible if it ever needs to be.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 4 — PROOF */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">
              We have worked with Daman and MENA Fintech.
            </SectionHeading>
            <LogoStrip label="We have worked with" partners={FINANCIAL_PARTNERS} />

            {/* Two stacked scope+outcome entries — one per partner. */}
            <ul className="flex flex-col divide-y divide-editorial-rule border-y border-editorial-rule">
              {FINANCIAL_PARTNERS.map((p) => (
                <li
                  key={p.slug}
                  className="flex flex-col gap-5 py-8 first:pt-8 last:pb-8"
                >
                  <div className="flex flex-col gap-2">
                    <h3 className="font-editorial-serif text-2xl font-medium text-editorial-ink">
                      {p.name}
                    </h3>
                    <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
                      {p.engagement}
                    </p>
                  </div>
                  <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/85">
                    {p.scope}
                  </p>
                  <div className="flex flex-col gap-1.5">
                    <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-muted">
                      Outcome
                    </p>
                    <p className="font-editorial-serif text-lg leading-snug text-editorial-ink">
                      {p.outcome}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </Section>

      <FinalCTA
        heading="Send us a market event. We&rsquo;ll send back a wrap."
        body={
          <p>
            Pick a recent earnings release, regulatory filing, or central-bank
            announcement. Inside 48 hours we come back with the verified alert,
            the explainer, the daily wrap, and the audio briefing, in your
            voice, with full source logs.
          </p>
        }
      />
    </>
  )
}
