import { Container, Section } from './Container'
import { SectionHeading } from './SectionHeading'
import { Prose } from './Prose'
import { PrimaryCTA } from './PrimaryCTA'

type Props = {
  heading: React.ReactNode
  body: React.ReactNode
  cta?: string
}

// Reusable closing CTA section. Used on Home §7.1.9 and most subpages.
export function FinalCTA({ heading, body, cta = 'Book a paid pilot' }: Props) {
  return (
    <Section spacing="lg" callout className="border-y border-editorial-ink/10">
      <Container size="default">
        <div className="flex flex-col items-start gap-8">
          <SectionHeading as="h2">{heading}</SectionHeading>
          <Prose size="lg">{body}</Prose>
          <PrimaryCTA size="lg">{cta}</PrimaryCTA>
        </div>
      </Container>
    </Section>
  )
}
