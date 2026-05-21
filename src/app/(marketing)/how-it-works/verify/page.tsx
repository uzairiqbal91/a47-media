import type { Metadata } from 'next'
import {
  Container,
  Section,
  AgentPageLayout,
  SectionHeading,
  Prose,
  EmbeddedChart,
  SlopeChart,
  ThreeStatBlock,
  PrimaryCTA,
  A47_NEWS_URL,
  CAL_BOOKING_URL,
} from '@/components/marketing/editorial'

export const metadata: Metadata = {
  title: 'Verify: Multi-source fact-checking before generation',
  description:
    'Verify benchmarks every claim against multiple independent sources before a single word is generated. The defense against AI hallucination, built into the workflow.',
  alternates: { canonical: '/how-it-works/verify' },
}

const STEPS = [
  {
    n: '01',
    title: 'Multi-source benchmarking',
    body: 'Verify pulls every reported version of the story from independent wires and primary sources. Disagreements between sources are flagged. Single-source claims are flagged. The agent writing the story never sees an unvetted fact.',
  },
  {
    n: '02',
    title: 'Multi-model claim audit',
    body: 'Each claim is independently audited by multiple frontier models running in parallel. Consensus is required to pass. Dissent is escalated to your editor.',
  },
  {
    n: '03',
    title: 'Source credibility scoring',
    body: 'Every source has a continuously-updated credibility score based on its track record. Your editor configures the threshold.',
  },
]

export default function VerifyPage() {
  return (
    <AgentPageLayout
      agentSlug="verify"
      eyebrow="Verify · Agent 2 of 6"
      h1={<>Verified before it&rsquo;s written.</>}
      subhead={
        <>
          Verify benchmarks every claim against multiple independent sources
          before a single word is generated. The defense against AI
          hallucination, built into the workflow.
        </>
      }
      ctaLabel="See verification in action"
      ctaHref={A47_NEWS_URL}
      ctaExternal
    >
      {/* SECTION 1 */}
      <Section spacing="lg" className="border-b border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1fr_1fr] lg:items-start lg:gap-16">
            <div className="flex flex-col gap-6">
              <SectionHeading eyebrow="The problem every editor has">
                &ldquo;How do I know it didn&rsquo;t make this up?&rdquo;
              </SectionHeading>
              <Prose>
                <p>
                  It&rsquo;s the only question that matters. AI can write
                  fluently. AI can write fast. AI cannot, by default, write
                  true. The latest fact-checking data shows{' '}
                  <a
                    href="https://reutersinstitute.politics.ox.ac.uk/news/ai-and-future-news-2026-what-we-learnt-about-its-impact-newsrooms-fact-checking-and-news"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    16% of audited claims now involve AI-generated content
                  </a>{' '}
                 , more than double the prior year. Hallucinations aren&rsquo;t
                  a bug, they&rsquo;re the failure mode of generative models
                  running without grounding.
                </p>
                <p>
                  Most newsrooms have responded by adding a fact-checking layer
                  on top. That works, slowly. It&rsquo;s also the most expensive
                  thing to scale. So either you don&rsquo;t scale, or you ship
                  hallucinations.
                </p>
                <p>
                  A47 doesn&rsquo;t sit on top of the production process. We sit
                  underneath it. Every claim is verified before generation, not
                  after.
                </p>
              </Prose>
            </div>
            <SlopeChart
              startLabel="2024"
              endLabel="2025"
              format={(n) => `${n}%`}
              series={[
                { name: 'AI content in fact-checks', start: 7, end: 16, primary: true },
              ]}
              caption='Share of fact-checked claims involving AI-generated content, more than doubled in 12 months. Source: Reuters Institute, "AI and the Future of News 2026."'
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 2 — HOW IT WORKS */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="flex flex-col gap-12">
            <SectionHeading eyebrow="How verification works" as="h2">
              Three checks. Every claim. Before generation.
            </SectionHeading>
            <ol className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule lg:grid-cols-3">
              {STEPS.map((step) => (
                <li
                  key={step.n}
                  className="flex flex-col gap-4 bg-editorial-bg p-8 sm:p-10"
                >
                  <span className="font-editorial-serif text-4xl font-medium text-editorial-rust tabular-nums">
                    {step.n}
                  </span>
                  <h3 className="font-editorial-serif text-2xl leading-tight text-editorial-ink">
                    {step.title}
                  </h3>
                  <p className="font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/85">
                    {step.body}
                  </p>
                </li>
              ))}
            </ol>
            <EmbeddedChart
              src="/marketing/agentic-newstoom/a47news-verified.webp"
              alt="Three stories on a47news.ai, each labelled with its source count (9 sources) and a verification status badge (Moderate, Low)."
              width={600}
              height={480}
              caption="Live on a47news.ai: every story shows its source count and verification status. If a claim can't be verified, it doesn't publish."
              className="mx-auto w-full max-w-xl"
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 3 — EDITOR CONTROLS */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Configurable" as="h2">
              Verification is configurable. Trust isn&rsquo;t.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Your editor sets the rules. Minimum source count. Minimum
                credibility threshold. Categories that always require human
                review (legal, health, breaking, politically sensitive). A47
                will not ship a story that fails your rules. The fall-back is
                always the editor.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 4 — STATS */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container size="wide">
          <div className="flex flex-col gap-12">
            <SectionHeading eyebrow="The proof" as="h2">
              Audited. Not asserted.
            </SectionHeading>
            <ThreeStatBlock
              stats={[
                {
                  value: '0.1%',
                  label:
                    'manual correction rate across 15,000+ published stories on a47news.ai',
                },
                {
                  value: '400+',
                  label: 'independent sources triangulated against',
                },
                {
                  value: '12 min',
                  label:
                    'median signal-to-published, with verification baked in, not bolted on',
                },
              ]}
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 5 — STANDALONE */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-6">
            <SectionHeading eyebrow="Verify standalone" as="h2">
              Verify, before the rest of the stack.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Newsrooms touching breaking news, regulated industries, or
                politically sensitive coverage often adopt Verify first, before
                the rest of the stack. They license verification as a standalone
                service, then expand to the full A47 workflow once the trust is
                built.
              </p>
            </Prose>
            <div>
              <PrimaryCTA href={CAL_BOOKING_URL}>Pilot Verify standalone</PrimaryCTA>
            </div>
          </div>
        </Container>
      </Section>
    </AgentPageLayout>
  )
}
