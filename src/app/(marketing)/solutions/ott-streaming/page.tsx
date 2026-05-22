import type { Metadata } from 'next'
import {
  Container,
  Section,
  PrimaryCTA,
  SectionHeading,
  Prose,
  LogoStrip,
  AssetExplosion,
  FinalCTA,
  NAMED_PARTNERS,
} from '@/components/marketing/editorial'

const mycoPartner = NAMED_PARTNERS.find((p) => p.slug === 'myco')
if (!mycoPartner) {
  throw new Error("ott-streaming page: 'myco' is missing from NAMED_PARTNERS")
}
// Re-bind so MYCO's declared type is non-undefined (the throw narrows the
// top-level flow but not closures, e.g. the JSX below).
const MYCO = mycoPartner

export const metadata: Metadata = {
  title: 'OTT & Streaming: Every show. Thirty assets. Thirty seconds.',
  description:
    'A47 turns one episode into thirty marketing assets, clips, articles, social packages, newsletters, push, all in your platform’s voice, all on schedule.',
  alternates: { canonical: '/solutions/ott-streaming' },
}

const HOW_A47 = [
  {
    title: 'Episode → assets, automatically.',
    body: 'We ingest the episode (or just the script, if it’s pre-release). Studio generates every marketing format, clips, articles, carousels, newsletters, push copy.',
  },
  {
    title: 'In your platform’s voice.',
    body: 'Editorial learns your editorial voice across content categories, drama is written differently from comedy, premium differently from tentpole.',
  },
  {
    title: 'Per-show, per-talent.',
    body: 'Top talent get their own voice profile inside Editorial. We can write in their voice, with their cadence, when they need to weigh in via social or partner channels.',
  },
  {
    title: 'Across every distribution surface.',
    body: 'Press ships to your CMS, your social channels, your newsletter, your DSP, your partner aggregators.',
  },
]

export default function OttStreamingPage() {
  return (
    <>
      {/* HERO */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-10">
            <SectionHeading eyebrow="OTT & Streaming" as="h1">
              Every show. Thirty pieces of content. Thirty seconds.
            </SectionHeading>
            <Prose size="lg" className="max-w-3xl">
              <p>
                OTT platforms produce more original content than they can
                promote. A47 turns one episode into thirty marketing assets:
                clips, articles, social packages, newsletters, push, all in
                your platform&rsquo;s voice, all on schedule.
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
              Your content team is buried.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Every original you greenlight needs a marketing surround:
                trailers, social cuts, articles, newsletters, push
                notifications, partner content, talent press. The bigger your
                slate gets, the further behind your surround falls. You ship the
                show; the surround ships two weeks late, or never. In-house
                teams burn out. External agencies price per asset and miss your
                brand. Either way, your retention metrics suffer because you
                missed the launch window.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 1.5 — ASSET EXPLOSION */}
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">One episode. Thirty assets.</SectionHeading>
            <AssetExplosion
              sourceLabel="1 episode"
              sourceSub="or just the script"
              count={30}
              items={[
                'Trailer',
                'Reel',
                'TikTok',
                'Short',
                'Article',
                'Carousel',
                'Newsletter',
                'Push',
              ]}
              countLabel="marketing assets, in your platform’s voice"
            />
          </div>
        </Container>
      </Section>

      {/* SECTION 2 — HOW */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">
              Episode in. Marketing surround out.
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

      {/* SECTION 3 — TYPICAL ENGAGEMENT */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading as="h2">
              Marketing surround for every episode, on schedule, in your voice.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Annual paid engagement, sized to slate volume and languages.
                Onboarding runs four to six weeks: brand DNA capture, slate
                ingestion, distribution integrations. From there, A47 produces
                the marketing surround for every episode, on schedule. Your
                team approves; we produce.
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
              We have worked with Myco.
            </SectionHeading>
            <LogoStrip label="We have worked with" partners={[MYCO]} />

            {/* Myco scope + outcome */}
            <div className="flex flex-col gap-5">
              <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-rust">
                {MYCO.engagement}
              </p>
              <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/85">
                Myco runs A47 across its sports streaming platform, anchored
                by the ICC × Myco AI Anthem, match-day social content
                automation across the cricket calendar (ICC and PSL Season 11),
                and a multi-region website content pipeline.
              </p>
              <div className="flex flex-col gap-2 border-t border-editorial-rule pt-5">
                <p className="font-editorial-sans text-xs font-semibold uppercase tracking-[0.18em] text-editorial-muted">
                  Outcome
                </p>
                <p className="font-editorial-serif text-xl leading-snug text-editorial-ink">
                  {MYCO.outcome}
                </p>
              </div>
            </div>
          </div>
        </Container>
      </Section>

      <FinalCTA
        heading="Show us your slate. We&rsquo;ll show you the surround."
        body={
          <p>
            Send a single episode or script. Inside 48 hours we ship a sample
            marketing surround in your platform&rsquo;s voice, clips, social,
            newsletter, push, partner blurbs. Use it or kill it.
          </p>
        }
      />
    </>
  )
}
