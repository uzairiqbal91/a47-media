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
  WorldReachMap,
  AGENT_MEDIA_BASE,
} from '@/components/marketing/editorial'
import { FadeUpOnScroll } from '@/components/marketing/motion'

export const metadata: Metadata = {
  title: 'Company: Built by operators who ran content at scale',
  description:
    'A47 was started by two operators who spent the last decade scaling digital media. Headquartered in Dubai. Engineered in Kuala Lumpur.',
  alternates: { canonical: '/company' },
}

const WHY_NOW = [
  {
    n: 'One',
    icon: 'Trust scaffolding',
    body: 'Model quality crossed the line where AI can be trusted to ship under a masthead, with the right scaffolding. Multi-model verification (the Verify approach) is the scaffolding.',
  },
  {
    n: 'Two',
    icon: 'Newsroom economics',
    body: 'Newsroom economics broke. U.S. newsroom employment is down 26% since 2008. UK and US journalism shed 3,000+ more jobs in 2025 alone. Headcount can’t be the answer.',
  },
  {
    n: 'Three',
    icon: 'Verification choke point',
    body: 'Verification became the choke point. AI-generated content jumped from 7% of fact-checked claims in 2024 to 16% in 2025. Hallucination is the reason most editors say no to AI. We built A47 around the verification problem first, the production engine second.',
  },
]

const FOUNDERS = [
  {
    name: 'Ali Rizvi',
    title: 'Co-founder & CEO',
    bio: 'Founder and operator of Nukta, a digital-first media company. Previously Chief Growth & Partnerships Officer at Nukta, Influencer Marketing & Live Commerce at Alibaba Group, and at VEON. LSE, BSc Business Management. Prior AI ventures: Botwa.ai, STech.ai. 10+ years across AI, media, and technology.',
    image: `${AGENT_MEDIA_BASE}/ali.jpg`,
  },
  {
    name: 'Andre Teow',
    title: 'Co-founder & CPO',
    bio: 'Co-founder of Tiki, India’s #2 short-video platform, scaled to 30M monthly active users in under two years. Founder of BlueBolt Labs, an AI product studio. Founder of the Build with AI community. Co-Principal at Seastar Partners. Ex-Rocket Internet. BA Economics, University of Waikato.',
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
                A47 was started by two operators who spent the last decade
                scaling digital media, and watched the industry try to solve
                newsroom decline by hiring less. We thought there was a better
                answer.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 1 — WHY NOW */}
      <Section spacing="lg" className="border-b border-editorial-rule bg-editorial-callout">
        <Container size="wide">
          <div className="flex flex-col gap-12">
            <SectionHeading as="h2">
              Three things changed in 18 months.
            </SectionHeading>
            <ol className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule lg:grid-cols-3">
              {WHY_NOW.map((point) => (
                <li
                  key={point.n}
                  className="flex flex-col gap-4 bg-editorial-bg p-8 sm:p-10"
                >
                  <span className="font-editorial-serif text-2xl font-medium uppercase tracking-[0.18em] text-editorial-rust">
                    {point.n}
                  </span>
                  <p className="font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/90">
                    {point.body}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </Container>
      </Section>

      {/* SECTION 2 — FOUNDERS */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-12">
            <SectionHeading as="h2">
              Two operators. One bet.
            </SectionHeading>
            <ul className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-16">
              {FOUNDERS.map((f) => (
                <li
                  key={f.name}
                  className="flex flex-col gap-6 border-t border-editorial-rule pt-8"
                >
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
                    <h3 className="font-editorial-serif text-3xl text-editorial-ink">
                      {f.name}
                    </h3>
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
            <div className="border-t border-editorial-rule pt-8">
              <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.16em] text-editorial-rust">
                Advisor
              </p>
              <div className="mt-4 flex flex-col gap-2">
                <h3 className="font-editorial-serif text-2xl text-editorial-ink">
                  Umair Masoom
                </h3>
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

      {/* SECTION 3 — WHY DUBAI / KL */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">
              Built where the industry is moving fastest.
            </SectionHeading>
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-16">
              <Prose>
                <p>
                  MENA digital media is among the fastest-growing publisher
                  markets in the world.{' '}
                  <a
                    href="https://www.grandviewresearch.com/horizon/outlook/digital-media-market/uae"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    The UAE digital media market alone is forecast to grow at a
                    12.2% CAGR through 2030
                  </a>
                  ; Saudi digital formats are growing at 26%. Dubai sits at the
                  center, the buyers are here, the audiences are next door,
                  and the regulatory environment is the most operator-friendly
                  in the region. We&rsquo;re headquartered here because
                  that&rsquo;s where the customers are.
                </p>
              </Prose>
              <Prose>
                <p>
                  Engineering runs from Kuala Lumpur. KL gives us senior
                  engineering talent at competitive cost, in a timezone that
                  overlaps with both Dubai and South Asia. We&rsquo;re building
                  the team we need where we can hire fastest. The customer base
                  is global; the back office is wherever the best engineers
                  are.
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
                'Malaysia',
                'Singapore',
              ]}
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 4 — WHAT WE BELIEVE */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading as="h2">
              Three sentences we hold to.
            </SectionHeading>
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

      {/* SECTION 5 — HIRING */}
      <Section spacing="md" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-6">
            <SectionHeading as="h2">
              We hire for shipping velocity, ownership, and proximity to the customer.
            </SectionHeading>
            <Prose size="lg">
              <p>
                We don&rsquo;t have a marketing team. This site is run by A47
                itself.
              </p>
            </Prose>
            <ArrowLink href="mailto:ali@a47.ae">
              Email us if you want in
            </ArrowLink>
          </div>
        </Container>
      </Section>

      <FinalCTA
        heading="Want to talk?"
        body={
          <p>
            Book a 30-minute call with Ali. We respond inside 12 hours, every
            working day.
          </p>
        }
      />
    </>
  )
}
