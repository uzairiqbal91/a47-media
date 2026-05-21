import type { Metadata } from 'next'
import {
  Container,
  Section,
  AgentPageLayout,
  SectionHeading,
  Prose,
  CAL_BOOKING_URL,
} from '@/components/marketing/editorial'
import { YouTubeEmbed } from '@/components/marketing/YouTubeEmbed'

export const metadata: Metadata = {
  title: 'Studio: Multi-format production from a single source',
  description:
    'Studio takes any verified, on-brand story and produces every format your masthead ships in, article, video, podcast, carousel, newsletter, alert, long read. Drops into your CMS.',
  alternates: { canonical: '/how-it-works/studio' },
}

const FORMATS = [
  {
    name: 'Article',
    body: 'Long-form, mid-length, or splash, in your house style.',
  },
  {
    name: 'Video package',
    body: 'Anchor-led explainer or B-roll cut, captioned, branded.',
  },
  {
    name: 'Podcast cut',
    body: 'Interview-style or single-host, in cloned reporter voices, ad-spaced.',
  },
  {
    name: 'Newsletter',
    body: 'Daily or breaking, in your existing template, with house links and house formatting.',
  },
  {
    name: 'Carousel',
    body: 'Single-story Instagram, LinkedIn, X carousels in your visual identity.',
  },
  {
    name: 'Alert',
    body: 'Push notification copy + lock-screen card.',
  },
  {
    name: 'Long read',
    body: 'Multi-source explainers and weekend features. Different model, different cadence.',
  },
]

export default function StudioPage() {
  return (
    <AgentPageLayout
      agentSlug="studio"
      eyebrow="Studio · Agent 5 of 6"
      h1={
        <>
          One source.
          <br />
          Every format. Seconds.
        </>
      }
      subhead={
        <>
          Studio takes any verified, on-brand story and produces every format
          your masthead ships in, article, video, podcast, carousel,
          newsletter, alert, long read. Drops straight into your CMS.
        </>
      }
      ctaLabel="Book a Studio demo"
      ctaHref={CAL_BOOKING_URL}
    >
      {/* SECTION 0 — SHOWREEL */}
      <Section spacing="lg" className="border-b border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col items-center gap-6">
            <YouTubeEmbed
              id="AyZKXCzesvo"
              title="A47 Media showreel"
              className="max-w-3xl"
            />
            <p className="font-editorial-sans text-sm italic text-editorial-muted">
              What Studio produces, on screen.
            </p>
          </div>
        </Container>
      </Section>

      {/* SECTION 1 — FORMATS */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">
              If you publish it, Studio produces it.
            </SectionHeading>
            <ul className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule sm:grid-cols-2 lg:grid-cols-3">
              {FORMATS.map((f) => (
                <li
                  key={f.name}
                  className="flex flex-col gap-3 bg-editorial-bg p-7"
                >
                  <h3 className="font-editorial-serif text-xl text-editorial-ink">
                    {f.name}
                  </h3>
                  <p className="font-editorial-sans text-[15px] leading-relaxed text-editorial-ink/85">
                    {f.body}
                  </p>
                </li>
              ))}
            </ul>
            <Prose>
              <p>
                Custom formats are normal. If you ship something we haven&rsquo;t
                listed, we build the template in your first week.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 2 — INPUT */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading as="h2">
              Wire copy. PDF. URL. Audio. Video. Brief.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Studio treats any source as raw material. A 200-word wire alert.
                A 40-page regulatory filing. A keynote video. A spreadsheet of
                company filings. A reporter&rsquo;s voice memo from the field.
                There is no formatting step. You give it the source. It returns
                every format you publish in.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 3 — TWO MODES */}
      <Section spacing="lg">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2">
              Review or automate. Story type by story type.
            </SectionHeading>
            <div className="grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule md:grid-cols-2">
              <div className="flex flex-col gap-3 bg-editorial-bg p-8">
                <h3 className="font-editorial-serif text-2xl text-editorial-ink">
                  Review mode
                </h3>
                <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/85">
                  Every story drafts to your editor&rsquo;s queue. Editor
                  approves, edits, or kills.
                </p>
              </div>
              <div className="flex flex-col gap-3 bg-editorial-bg p-8">
                <h3 className="font-editorial-serif text-2xl text-editorial-ink">
                  Automate mode
                </h3>
                <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/85">
                  Stories ship under your masthead with no human in the loop.
                  Used for breaking, market alerts, sports scores, and other
                  formats where speed beats review.
                </p>
              </div>
            </div>
            <Prose>
              <p>
                Most publishers run review mode for features and longform,
                automate mode for breaking and alerts. The mix is yours to set,
                story type by story type.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>
    </AgentPageLayout>
  )
}
