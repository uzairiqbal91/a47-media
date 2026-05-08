import type { Metadata } from 'next'
import {
  Container,
  Section,
  SectionHeading,
  Prose,
  ThreeStatBlock,
  ArrowLink,
  FinalCTA,
  A47_NEWS_URL,
  NAMED_PARTNERS,
} from '@/components/marketing/editorial'

export const metadata: Metadata = {
  title: 'Customers — The publishers running on A47',
  description:
    'Four named partners. A live newsroom shipping 50,000+ stories. Active pilots with publishers, OTT platforms, and financial media across MENA, South Asia, the UK, and the US.',
  alternates: { canonical: '/customers' },
}

const ANONYMIZED = [
  'A top-3 GCC newsroom',
  'The leading English-language daily in South Asia',
  'A major UK tabloid group',
  'A leading financial intelligence platform',
]

export default function CustomersPage() {
  return (
    <>
      {/* HERO */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="Customers" as="h1">
              Built with the publishers using it.
            </SectionHeading>
            <Prose size="lg" className="max-w-3xl">
              <p>
                Four named partners. A live newsroom shipping 50,000+ stories.
                Active pilots with publishers, OTT platforms, and financial
                media across MENA, South Asia, the UK, and the US.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 1 — NAMED PARTNERS */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="Named partners" as="h2">
              Four publishers shipping under A47.
            </SectionHeading>
            <ul className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule sm:grid-cols-2">
              {NAMED_PARTNERS.map((p) => (
                <li
                  key={p.slug}
                  className="flex flex-col gap-6 bg-editorial-bg p-10"
                >
                  <div className="flex flex-col gap-2">
                    <h3 className="font-editorial-serif text-3xl font-medium text-editorial-ink">
                      {p.name}
                    </h3>
                    <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
                      {p.engagement}
                    </p>
                  </div>
                  <p className="font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/85">
                    {p.scope}
                  </p>
                  <div className="mt-auto flex flex-col gap-2 border-t border-editorial-rule pt-5">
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

      {/* SECTION 2 — ANONYMIZED */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Anonymized engagements" as="h2">
              We&rsquo;re also in active engagement with:
            </SectionHeading>
            <ul className="flex flex-col divide-y divide-editorial-rule border-y border-editorial-rule">
              {ANONYMIZED.map((line) => (
                <li
                  key={line}
                  className="py-5 font-editorial-serif text-xl text-editorial-ink sm:text-2xl"
                >
                  {line}
                </li>
              ))}
            </ul>
            <p className="font-editorial-sans text-sm italic text-editorial-muted">
              References available under NDA.
            </p>
          </div>
        </Container>
      </Section>

      {/* SECTION 3 — LIVE NEWSROOM */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-12">
            <div className="flex flex-col gap-6">
              <SectionHeading eyebrow="And our own" as="h2">
                a47news.ai — the longest-running A47 deployment.
              </SectionHeading>
              <Prose size="lg">
                <p>
                  a47news.ai is a working publication operated entirely by A47.
                  Every story, every image, every alert produced and shipped
                  without human intervention. We run it the same way we&rsquo;d
                  run yours. It&rsquo;s the longest-running A47 deployment in
                  production.
                </p>
              </Prose>
            </div>
            <ThreeStatBlock
              stats={[
                { value: '50,000+', label: 'stories shipped' },
                {
                  value: '400+',
                  label:
                    'sources monitored — including The New York Post, Al Jazeera, BBC News, Financial Times, Bloomberg',
                },
                {
                  value: '40 min',
                  label:
                    'median cluster-to-publish · 0.1% manual correction rate',
                },
              ]}
            />
            <div>
              <ArrowLink href={A47_NEWS_URL} external>
                Visit the live newsroom
              </ArrowLink>
            </div>
          </div>
        </Container>
      </Section>

      {/* SECTION 4 — WHAT THE NUMBERS MEAN */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="What these numbers mean" as="h2">
              30–100 FTEs of output. Inference cost. Unattended.
            </SectionHeading>
            <Prose size="lg">
              <p>
                A traditional newsroom shipping at this volume requires 30–100+
                editorial FTEs. We do it for inference cost, agentically,
                unattended. The unit economics work because the production layer
                is automated. The trust works because every story is
                multi-source verified before generation.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      <FinalCTA
        heading="See A47 run a story for you."
        body={
          <p>
            Send three URLs from your masthead. Inside 48 hours we come back
            with the same stories — verified, written in your editorial voice,
            produced as video, podcast, article, and carousel.
          </p>
        }
      />
    </>
  )
}
