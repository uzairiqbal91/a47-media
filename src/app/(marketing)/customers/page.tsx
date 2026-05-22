import type { Metadata } from 'next'
import {
  Container,
  Section,
  SectionHeading,
  Prose,
  ThreeStatBlock,
  HeadcountCompare,
  WorldReachMap,
  FinalCTA,
  AGENT_MEDIA_BASE,
  PARTNER_LOGOS,
  NAMED_PARTNERS,
} from '@/components/marketing/editorial'
import { AssetPlaceholder } from '@/components/marketing/AssetPlaceholder'
import { LoopingVideo } from '@/components/marketing/LoopingVideo'
import { LiveNewsroom } from '@/components/marketing/LiveNewsroom'

// Representative visual per partner: video loops where we have footage,
// browser-chrome screenshot placeholders until those are supplied (punch-list).
const CUSTOMER_VISUALS: Record<
  string,
  { video?: string; poster?: string; placeholder?: string }
> = {
  myco: { video: `${AGENT_MEDIA_BASE}/myco-loop.mp4`, poster: `${AGENT_MEDIA_BASE}/myco-poster.jpg` },
  timebeam: { video: `${AGENT_MEDIA_BASE}/timebeam-loop.mp4`, poster: `${AGENT_MEDIA_BASE}/timebeam-poster.jpg` },
  'daman-markets': { placeholder: 'Daman article, browser-chrome screenshot' },
  'mena-fintech': { placeholder: 'MENA Fintech homepage, browser-chrome screenshot' },
}

export const metadata: Metadata = {
  title: 'Customers: The publishers running on A47',
  description:
    'Four named partners. A live newsroom shipping 15,000+ stories. Active pilots with publishers, OTT platforms, and financial media across MENA, South Asia, the UK, and the US.',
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
                Four named partners. A live newsroom shipping 15,000+ stories.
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
            <SectionHeading as="h2">
              Four publishers shipping under A47.
            </SectionHeading>
            <ul className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule sm:grid-cols-2">
              {NAMED_PARTNERS.map((p) => {
                const visual = CUSTOMER_VISUALS[p.slug]
                const logo = PARTNER_LOGOS[p.slug]
                return (
                <li
                  key={p.slug}
                  className="flex flex-col gap-6 bg-editorial-bg p-10"
                >
                  <div className="overflow-hidden rounded-sm border border-editorial-rule">
                    {visual?.video ? (
                      <LoopingVideo
                        src={visual.video}
                        poster={visual.poster as string}
                        className="aspect-video"
                      />
                    ) : logo ? (
                      <div className="flex aspect-video items-center justify-center bg-editorial-callout p-8">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={logo}
                          alt={`${p.name} logo`}
                          className="max-h-14 w-auto max-w-[65%] opacity-80"
                          loading="lazy"
                          decoding="async"
                        />
                      </div>
                    ) : (
                      <AssetPlaceholder
                        label={visual?.placeholder ?? `${p.name}, representative visual`}
                        aspectClassName="aspect-video"
                      />
                    )}
                  </div>
                  <div className="flex flex-col gap-2">
                    {logo && visual?.video ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={logo} alt={p.name} className="h-5 w-auto self-start opacity-75" loading="lazy" decoding="async" />
                    ) : null}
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
                )
              })}
            </ul>
          </div>
        </Container>
      </Section>

      {/* SECTION 2 — ANONYMIZED */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading as="h2">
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
              <SectionHeading as="h2">
                a47news.ai, the longest-running A47 deployment.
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
            <LiveNewsroom />
            <ThreeStatBlock
              stats={[
                { value: '15,000+', label: 'stories shipped' },
                {
                  value: '400+',
                  label:
                    'sources monitored, including The New York Post, Al Jazeera, BBC News, Financial Times, Bloomberg',
                },
                {
                  value: '12 min',
                  label:
                    'median signal-to-published · 0.1% manual correction rate',
                },
              ]}
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 4 — WHAT THE NUMBERS MEAN */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading as="h2">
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
            <HeadcountCompare />
          </div>
        </Container>
      </Section>

      <FinalCTA
        heading="See A47 run a story for you."
        body={
          <p>
            Send three URLs from your masthead. Inside 48 hours we come back
            with the same stories, verified, written in your editorial voice,
            produced as video, podcast, article, and carousel.
          </p>
        }
      />
    </>
  )
}
