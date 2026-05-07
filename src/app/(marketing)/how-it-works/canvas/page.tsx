import type { Metadata } from 'next'
import {
  Container,
  Section,
  AgentPageLayout,
  SectionHeading,
  Prose,
  A47_NEWS_URL,
} from '@/components/marketing/editorial'

export const metadata: Metadata = {
  title: 'Canvas — AI writing in your editorial voice',
  description:
    'Once Verify has confirmed the facts, Canvas researches, frames, and writes the story in your editorial voice. Three frontier models in parallel. The strongest draft wins.',
  alternates: { canonical: '/how-it-works/canvas' },
}

export default function CanvasPage() {
  return (
    <AgentPageLayout
      agentSlug="canvas"
      eyebrow="Canvas · Agent 3 of 6"
      h1={
        <>
          Canvas researches.
          <br />
          Drafts. Frames.
        </>
      }
      subhead={
        <>
          Once Verify has confirmed the facts, Canvas researches additional
          context, frames the story for your audience, and writes — running
          three frontier models in parallel and picking the best output.
        </>
      }
      ctaLabel="See Canvas in action"
      ctaHref={A47_NEWS_URL}
      ctaExternal
    >
      {/* SECTION 1 */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Three models" as="h2">
              Three frontier models. The strongest draft wins.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Three independent frontier models each draft the story in
                parallel. The best output — judged against your editorial
                standards — is shipped. Single-model production is a single
                point of failure. Canvas eliminates it.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 2 */}
      <Section spacing="lg" className="border-y border-editorial-rule bg-editorial-callout">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Conditioned on you" as="h2">
              Writes to your Editorial.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Canvas doesn&rsquo;t write generic AI prose. Every output is
                conditioned on your Editorial — your stance, your audience, your
                recurring perspectives, your structural conventions. The version
                your readers see is the version that passed three model checks
                and your editorial enforcement.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 3 */}
      <Section spacing="lg">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Context, not replacement" as="h2">
              Canvas doesn&rsquo;t replace your reporters. It does the surrounding
              work.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Original reporting, source relationships, scoops, judgment —
                that stays with your newsroom. Canvas handles the surrounding
                work: research, context-gathering, the structural draft, the
                format adaptations. Your reporters file. Canvas amplifies.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>

      {/* SECTION 4 */}
      <Section spacing="lg" className="border-t border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow="Categories" as="h2">
              Every category your masthead covers.
            </SectionHeading>
            <Prose size="lg">
              <p>
                Canvas handles every category your masthead covers — breaking,
                explainer, feature, opinion, market wrap, podcast script, video
                script, alert, long read. Each has its own conventions. Canvas
                has trained models for each.
              </p>
            </Prose>
          </div>
        </Container>
      </Section>
    </AgentPageLayout>
  )
}
