import type { Metadata } from 'next'
import Image from 'next/image'
import {
  Container,
  Section,
  SectionHeading,
  Prose,
  PullQuote,
  ArrowLink,
  FinalCTA,
  HeadcountCompare,
  WorldReachMap,
  AGENT_MEDIA_BASE,
} from '@/components/marketing/editorial'
import { CountUp, FadeUpOnScroll } from '@/components/marketing/motion'

export const metadata: Metadata = {
  title: 'Company: Built by operators who ran content at scale',
  description:
    'A47 was started by two operators who spent the last decade scaling digital media. Headquartered in Dubai. Engineered in Kuala Lumpur.',
  alternates: { canonical: '/about-us' },
}

// Why-now beats. Each leads with a large figure (animated) or a short kicker, so
// the proof reads as data, not gray body copy.
const WHY_NOW = [
  {
    n: 'One',
    kicker: 'The threshold',
    body: 'Model quality crossed the line where AI can be trusted to ship under a masthead, with the right scaffolding. Multi-source, multi-model verification is that scaffolding, and it is finally good enough.',
  },
  {
    n: 'Two',
    figure: 26,
    suffix: '%',
    body: 'of U.S. newsroom jobs are gone since 2008, with 3,000+ more cut across UK and US journalism in 2025 alone. Headcount can no longer be the answer.',
  },
  {
    n: 'Three',
    figure: 16,
    suffix: '%',
    body: 'of fact-checked claims now involve AI-generated content, double the prior year. Hallucination is why most editors still say no to AI. We built A47 around verification first, the production engine second.',
  },
] as const

// Founder pedigree, shown as wordmarks (honest, no broken logo assets).
const PEDIGREE = ['Nukta', 'ARY', 'Alibaba', 'Tiki', 'Rocket Internet', 'Build with AI'] as const

const FOUNDERS = [
  {
    name: 'Ali Rizvi',
    title: 'Co-founder & CEO',
    bio: 'Founding team and Chief Growth Officer at Nukta, a $22M PE-backed digital newsroom scaled to 200 staff across three countries (1B views in 12 months, acquired by ARY). Built Alibaba’s live-commerce business in South Asia from zero, an Effie Gold winner. Began in journalism at Dawn and Pakistan State TV, and founded Profit magazine. LSE, BSc Business Management.',
    image: `${AGENT_MEDIA_BASE}/ali.jpg`,
  },
  {
    name: 'Andre Teow',
    title: 'Co-founder & CPO',
    bio: 'Co-founded Tiki, India’s #2 short-video platform, scaled 0 to 30M monthly users in 24 months at 75% retention. Founder of Blue Bolt Labs, an AI product studio, and of Build with AI, South East Asia’s most active AI builder community (sponsored by OpenAI, Anthropic, and Vercel). Ex-Rocket Internet. Stanford GSB executive education; BA Economics, University of Waikato.',
    image: `${AGENT_MEDIA_BASE}/andre.jpg`,
  },
]

const BELIEFS = [
  'Editorial judgment scales with humans. Production scales with machines.',
  'Verification is not a feature. It’s the foundation.',
  'Speed without rigor is noise. Rigor without speed is irrelevance. Both, or neither.',
]

export default function CompanyPage() {
  return (
    <>
      {/* HERO */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="Company" as="h1">
              We&rsquo;ve run newsrooms.
              <br />
              Now we&rsquo;re rebuilding them.
            </SectionHeading>
            <Prose size="lg" className="max-w-3xl">
              <p>
                A47 was started by two operators who spent the last decade scaling
                digital media, and watched the industry try to solve newsroom
                decline by hiring less. We thought there was a better answer.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* WHY NOW */}
      <Section spacing="lg" className="border-b border-editorial-rule bg-editorial-callout">
        <Container size="wide">
          <div className="flex flex-col gap-12">
            <SectionHeading as="h2">Three things changed in 18 months.</SectionHeading>
            <ol className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule lg:grid-cols-3">
              {WHY_NOW.map((point) => (
                <li key={point.n} className="flex flex-col gap-5 bg-editorial-bg p-8 sm:p-10">
                  {'figure' in point ? (
                    <span className="font-editorial-serif text-5xl font-medium leading-none text-editorial-rust tabular-nums sm:text-6xl">
                      <CountUp value={point.figure} suffix={point.suffix} />
                    </span>
                  ) : (
                    <span className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
                      {point.kicker}
                    </span>
                  )}
                  <p className="font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/90">
                    {point.body}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </Container>
      </Section>

      {/* HEADCOUNT THESIS */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:gap-16">
            <div className="flex flex-col gap-6">
              <SectionHeading as="h2">Headcount can&rsquo;t be the answer.</SectionHeading>
              <Prose>
                <p>
                  The output a shrinking newsroom needs would take 30 to 100
                  editorial staff. A47 ships it with two people and six agents,
                  running unattended. That is the whole bet: editorial judgment
                  stays human, production goes to machines.
                </p>
              </Prose>
            </div>
            <HeadcountCompare />
          </div>
        </Container>
      </Section>

      {/* FOUNDERS */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-12">
            <SectionHeading as="h2">Two operators. One bet.</SectionHeading>
            {/* Pedigree wordmarks */}
            <div className="flex flex-col gap-4 border-y border-editorial-rule py-6">
              <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.16em] text-editorial-muted">
                Operators from
              </p>
              <ul className="flex flex-wrap items-baseline gap-x-8 gap-y-3">
                {PEDIGREE.map((p) => (
                  <li
                    key={p}
                    className="font-editorial-serif text-xl text-editorial-ink/70 sm:text-2xl"
                  >
                    {p}
                  </li>
                ))}
              </ul>
            </div>
            <ul className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-16">
              {FOUNDERS.map((f) => (
                <li key={f.name} className="flex flex-col gap-6">
                  <div className="relative aspect-[4/5] w-full max-w-[320px] overflow-hidden rounded-sm border border-editorial-rule bg-editorial-callout">
                    <Image
                      src={f.image}
                      alt={`${f.name}, ${f.title}, A47 Media`}
                      fill
                      sizes="(max-width: 768px) 100vw, 320px"
                      className="object-cover"
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <h3 className="font-editorial-serif text-3xl text-editorial-ink">{f.name}</h3>
                    <p className="font-editorial-sans text-sm font-medium uppercase tracking-[0.16em] text-editorial-rust">
                      {f.title}
                    </p>
                  </div>
                  <p className="font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/85">
                    {f.bio}
                  </p>
                </li>
              ))}
            </ul>
            {/* Advisor */}
            <div className="flex items-start gap-5 border-t border-editorial-rule pt-8">
              <span
                className="grid h-14 w-14 shrink-0 place-items-center rounded-full border border-editorial-rule bg-editorial-callout font-editorial-serif text-lg text-editorial-ink"
                aria-hidden="true"
              >
                UM
              </span>
              <div className="flex flex-col gap-2">
                <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.16em] text-editorial-rust">
                  Advisor
                </p>
                <h3 className="font-editorial-serif text-2xl text-editorial-ink">Umair Masoom</h3>
                <p className="max-w-2xl font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/85">
                  Founder of Myco, one of South Asia&rsquo;s largest OTT platforms
                  (~10M monthly active users, exclusive cricket and football rights).
                  Group Head of Marketing at Gargash Enterprises. Brings GCC and South
                  Asia distribution.
                </p>
              </div>
            </div>
          </div>
        </Container>
      </Section>

      {/* WHY DUBAI / KL */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">Built where the industry is moving fastest.</SectionHeading>
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-16">
              <Prose>
                <p>
                  MENA digital media is among the fastest-growing publisher markets
                  in the world.{' '}
                  <a
                    href="https://www.grandviewresearch.com/horizon/outlook/digital-media-market/uae"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    The UAE digital media market alone is forecast to grow at a 12.2%
                    CAGR through 2030
                  </a>
                  , and Saudi digital formats are growing at 26%. Dubai sits at the
                  center: the buyers are here, the audiences are next door, and the
                  regulatory environment is the most operator-friendly in the region.
                </p>
              </Prose>
              <Prose>
                <p>
                  Engineering runs from Kuala Lumpur. KL gives us senior engineering
                  talent at competitive cost, in a timezone that overlaps both Dubai
                  and South Asia. The customer base is global; the back office is
                  wherever the best engineers are.
                </p>
              </Prose>
            </div>
            <WorldReachMap
              hubs={[
                { label: 'Dubai', lon: 55.3, lat: 25.2 },
                { label: 'Kuala Lumpur', lon: 101.7, lat: 3.14 },
              ]}
              customers={[
                { label: 'United States', lon: -96, lat: 39 },
                { label: 'United Kingdom', lon: -1.5, lat: 52.5 },
                { label: 'Pakistan', lon: 69.5, lat: 30.5 },
                { label: 'Singapore', lon: 103.8, lat: 1.35 },
              ]}
              legendCustomerNames={[
                'United States',
                'United Kingdom',
                'Pakistan',
                'Singapore',
              ]}
            />
          </div>
        </Container>
      </Section>

      {/* WHAT WE BELIEVE */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading as="h2">Three sentences we hold to.</SectionHeading>
            <ul className="flex flex-col gap-8">
              {BELIEFS.map((belief, i) => (
                <li key={belief}>
                  <FadeUpOnScroll delayMs={i * 120}>
                    <PullQuote attribution={`Belief ${i + 1}`}>{belief}</PullQuote>
                  </FadeUpOnScroll>
                </li>
              ))}
            </ul>
          </div>
        </Container>
      </Section>

      {/* HIRING */}
      <Section spacing="md" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-6">
            <SectionHeading as="h2">
              We hire for shipping velocity, ownership, and proximity to the customer.
            </SectionHeading>
            <Prose size="lg">
              <p>We don&rsquo;t have a marketing team. This site is run by A47 itself.</p>
            </Prose>
            <ArrowLink href="mailto:ali@a47.ae">Email us if you want in</ArrowLink>
          </div>
        </Container>
      </Section>

      <FinalCTA
        heading="Want to talk?"
        body={
          <p>
            Book a 30-minute call with Ali. We respond inside 12 hours, every working
            day.
          </p>
        }
      />
    </>
  )
}
