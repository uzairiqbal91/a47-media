import type { Metadata } from 'next'
import {
  Container,
  Section,
  AgentPageLayout,
  SectionHeading,
  Prose,
  CAL_BOOKING_URL,
} from '@/components/marketing/editorial'

export const metadata: Metadata = {
  title: "Editorial: Your masthead's editorial DNA, cloned",
  description:
    'Editorial learns how your publication thinks, voice, stance, audience, recurring perspectives, and applies it to everything A47 produces. Not a brand voice tool. A masthead in code.',
  alternates: { canonical: '/how-it-works/editorial' },
}

const VOICE_DIMENSIONS = [
  {
    label: 'Stance',
    body: 'How does your masthead read a story? Adversarial? Explanatory? Skeptical? Optimistic about technology, pessimistic about institutions?',
  },
  {
    label: 'Audience',
    body: 'Who is the reader? An executive in Dubai? A retail investor in Mumbai? A trade buyer in Lagos? Stories are written for them, not at them.',
  },
  {
    label: 'Frame',
    body: "What's the lens you cover the world through? Geopolitics first? Capital markets first? Consumer first?",
  },
  {
    label: 'Recurring perspectives',
    body: 'Your masthead has positions on recurring topics, crypto, AI safety, monetary policy, the local opposition. Editorial learns and applies them.',
  },
]

const TRAINING_STEPS = [
  {
    n: '01',
    title: 'Archive ingestion',
    body: '18–24 months of your published archive: articles, podcasts, social. The full corpus.',
  },
  {
    n: '02',
    title: 'Stylebook ingestion',
    body: 'Your house style guide, editorial standards, do-not-use lists, preferred sourcing conventions. Treated as constraints, not suggestions.',
  },
  {
    n: '03',
    title: 'Editor calibration',
    body: 'Your editor reviews 50–100 generated samples, flags what’s off. Editorial updates against the corrections. Iteration runs until your editor approves a clean batch.',
  },
]

const REPLACES = [
  {
    title: 'Style desk',
    body: 'Continuous enforcement of your house style across every byline and channel.',
  },
  {
    title: 'Senior editor review',
    body: 'Stance and tone consistency that today only your most senior editors can guarantee.',
  },
  {
    title: 'New-hire training',
    body: 'Onboarding a reporter to your editorial DNA takes 6–12 months. Editorial is fluent on day one.',
  },
]

export default function EditorialPage() {
  return (
    <AgentPageLayout
      agentSlug="editorial"
      eyebrow="Editorial · Agent 4 of 6"
      h1={
        <>
          Your editorial DNA.
          <br />
          Cloned.
        </>
      }
      subhead={
        <>
          Editorial learns how your publication thinks, voice, stance,
          audience, recurring perspectives, and applies it to everything A47
          produces. Not a brand voice tool. A masthead in code.
        </>
      }
      ctaLabel="Book an Editorial demo"
      ctaHref={CAL_BOOKING_URL}
    >
      {/* SECTION 1 — DIMENSIONS */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="What brand voice tools miss" as="h2">
              Voice is the smallest dimension.
            </SectionHeading>
            <Prose size="lg">
              <p>
                &ldquo;Brand voice&rdquo; tools learn your tone and your
                vocabulary. That&rsquo;s the easy part. They miss the four
                things that actually distinguish a publication from a tool
                generating content with that publication&rsquo;s name on it:
              </p>
            </Prose>
            <ul className="flex flex-col divide-y divide-editorial-rule border-y border-editorial-rule">
              {VOICE_DIMENSIONS.map((dim) => (
                <li
                  key={dim.label}
                  className="grid grid-cols-1 gap-3 py-7 md:grid-cols-[220px_1fr] md:gap-10"
                >
                  <h3 className="font-editorial-serif text-2xl text-editorial-ink">
                    {dim.label}
                  </h3>
                  <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/85">
                    {dim.body}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </Section>

      {/* SECTION 2 — TRAINING */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container size="wide">
          <div className="flex flex-col gap-12">
            <SectionHeading eyebrow="How Editorial is built" as="h2">
              Three weeks of training. One masthead in code.
            </SectionHeading>
            <ol className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule lg:grid-cols-3">
              {TRAINING_STEPS.map((step) => (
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
            <Prose size="lg">
              <p>
                From there, Editorial compounds. Every published story, every
                editor edit, every reader signal feeds back into the model. The
                longer you run on A47, the more like you we sound.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 3 — MULTIPLE VOICES */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Multiple voices" as="h2">
              One publication. Many bylines.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Most publishers have a house voice and several distinctive
                reporter voices. Editorial stores all of them. Your house voice
                runs by default. Your senior columnists keep their voices when
                their bylines run. We can clone individual reporters if you want
                their cadence preserved.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 4 — REGIONAL & MULTILINGUAL */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Multilingual" as="h2">
              English. Arabic. Urdu. Hindi. Chinese. The same Editorial, five languages.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Built in Dubai, engineered in Kuala Lumpur, designed for
                publishers who write across languages. Editorial preserves your
                editorial standpoint when stories cross-translate, so the
                Arabic version reads like your masthead, not like a translation.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 5 — WHAT IT REPLACES */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="What Editorial replaces" as="h2">
              Three roles, fluent on day one.
            </SectionHeading>
            <ul className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule md:grid-cols-3">
              {REPLACES.map((r) => (
                <li
                  key={r.title}
                  className="flex flex-col gap-3 bg-editorial-bg p-8"
                >
                  <h3 className="font-editorial-serif text-xl text-editorial-ink">
                    {r.title}
                  </h3>
                  <p className="font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/85">
                    {r.body}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </Section>
    </AgentPageLayout>
  )
}
