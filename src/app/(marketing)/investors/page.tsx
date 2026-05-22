import type { Metadata } from 'next'
import {
  Container,
  Section,
  SectionHeading,
  Prose,
  ThreeStatBlock,
  ArrowLink,
  A47_NEWS_URL,
} from '@/components/marketing/editorial'
import { InvestorInquiryForm } from './InvestorInquiryForm'

export const metadata: Metadata = {
  title: 'For investors: The agentic newsroom, running today',
  description:
    'AI-native services is consensus among the best funds. The open question is who owns the publisher vertical. A47 already does, with a live, dogfooded newsroom doing 15,000+ verified stories at $0.20 each. Request the deck.',
  alternates: { canonical: '/investors' },
}

export default function InvestorsPage() {
  return (
    <>
      {/* HERO */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="For investors" as="h1">
              AI-native services is consensus. The question is who owns the
              publisher vertical.
            </SectionHeading>
            <Prose size="lg" className="max-w-3xl">
              <p>
                A47 already does. A live, dogfooded newsroom shipping 15,000+
                verified stories at $0.20 each, with a pipeline of publishers, all
                inbound. We were the publisher; we built the engine for ourselves,
                and now we run it for them.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* THE 80-SECOND STORY */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <figure className="flex flex-col gap-7">
            <SectionHeading eyebrow="Watch" as="h2">
              The 80-second story.
            </SectionHeading>
            <div className="overflow-hidden rounded-lg border border-editorial-rule bg-editorial-callout">
              <video
                className="aspect-video w-full"
                controls
                playsInline
                preload="none"
                poster="/marketing/investor-explainer-poster.jpg"
                aria-label="A47 investor explainer: how an AI-run newsroom rebuilds the economics of news"
              >
                <source src="/marketing/investor-explainer.mp4" type="video/mp4" />
                <track
                  kind="captions"
                  src="/marketing/investor-explainer.vtt"
                  srcLang="en"
                  label="English"
                  default
                />
              </video>
            </div>
            <figcaption className="font-editorial-sans text-sm text-editorial-muted">
              Narrated, 80 seconds. Produced by the same engine that runs a47news.ai.
            </figcaption>
          </figure>
        </Container>
      </Section>

      {/* TRACTION */}
      <Section spacing="lg" className="border-b border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">Real, and running today.</SectionHeading>
            <ThreeStatBlock
              stats={[
                { value: '15,000+', label: 'verified stories shipped from a47news.ai, fully automated' },
                { value: '$0.20', label: 'cost per multi-format story, 400x to 5,000x cheaper than a desk' },
                { value: '0.1%', label: 'manual correction rate, 100% multi-source verified' },
              ]}
            />
            <Prose>
              <p>
                Roughly 500 stories a day, in five languages, across article,
                video, audio, and social. Five paid engagements delivered, three
                recurring, zero spent on acquisition. The proof is the product:{' '}
                <a href={A47_NEWS_URL} target="_blank" rel="noopener noreferrer">
                  see it run live at a47news.ai
                </a>
                .
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* WHY NOW */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-2 lg:gap-16">
            <div className="flex flex-col gap-6">
              <SectionHeading as="h2">Why now.</SectionHeading>
              <Prose>
                <p>
                  Two curves crossed in 2024 to 2026: agentic AI got good enough to
                  run a newsroom end to end, and capital reorganized around
                  AI-native services. Sequoia calls services the new software; YC&rsquo;s
                  requests for startups ask for companies that sell the work, not the
                  tool. A47 is that company, in news.
                </p>
              </Prose>
            </div>
            <div className="flex flex-col gap-6">
              <SectionHeading as="h2">The opportunity.</SectionHeading>
              <Prose>
                <p>
                  Of the ~12,900 to 18,000 news publishers worldwide (IBISWorld,
                  WAN-IFRA), we target the top tier with $1M+ content budgets. At
                  roughly $150K ARR each, that is an ~$825M wedge, before the larger
                  mid-market opens on a self-serve platform. The moat compounds:
                  per-client editorial DNA deepens every month, and switching means
                  rebuilding it from zero.
                </p>
              </Prose>
            </div>
          </div>
        </Container>
      </Section>

      {/* TEAM */}
      <Section spacing="md" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-6">
            <SectionHeading as="h2">Operators, not tourists.</SectionHeading>
            <Prose size="lg">
              <p>
                Built by Ali Rizvi, who scaled a $22M PE-backed newsroom to 200 staff
                before this (acquired by ARY), and Andre Teow, who scaled India&rsquo;s
                #2 short-video platform to 30M users in under two years. One ran the
                exact newsroom A47 replaces; the other scaled the content platform.
              </p>
            </Prose>
            <ArrowLink href="/company">Meet the team</ArrowLink>
          </div>
        </Container>
      </Section>

      {/* REQUEST THE DECK */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="grid grid-cols-1 gap-12 lg:grid-cols-[1fr_1.3fr] lg:gap-16">
            <div className="flex flex-col gap-6">
              <SectionHeading as="h2">Request the deck.</SectionHeading>
              <Prose>
                <p>
                  We share the deck, the numbers, and a walkthrough of the live
                  newsroom directly. Tell us a little about you and we&rsquo;ll send
                  the materials.
                </p>
              </Prose>
            </div>
            <InvestorInquiryForm />
          </div>
        </Container>
      </Section>
    </>
  )
}
