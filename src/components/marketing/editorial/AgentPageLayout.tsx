import type { ReactNode } from 'react'
import { Container, Section } from './Container'
import { SectionHeading } from './SectionHeading'
import { Prose } from './Prose'
import { PrimaryCTA } from './PrimaryCTA'
import { SixAgentGrid } from './SixAgentGrid'
import { AGENTS } from './constants'

type Props = {
  agentSlug: (typeof AGENTS)[number]['slug']
  eyebrow: string
  h1: ReactNode
  subhead: ReactNode
  ctaLabel?: string
  ctaHref?: string
  ctaExternal?: boolean
  children: ReactNode
}

// Shared chrome for the six agent pages — hero + body slot + cross-link grid.
export function AgentPageLayout({
  agentSlug,
  eyebrow,
  h1,
  subhead,
  ctaLabel,
  ctaHref,
  ctaExternal,
  children,
}: Props) {
  const agent = AGENTS.find((a) => a.slug === agentSlug)
  return (
    <>
      <Section spacing="lg" className="border-b border-editorial-rule">
        <Container>
          <div className="flex flex-col gap-8">
            {agent && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/marketing/agents/${agent.slug}.svg`}
                alt={`${agent.name} agent mark`}
                className="h-20 w-20 object-contain sm:h-24 sm:w-24"
                decoding="async"
              />
            )}
            <SectionHeading as="h1" eyebrow={eyebrow}>
              {h1}
            </SectionHeading>
            <Prose size="lg" className="max-w-3xl">
              <p>{subhead}</p>
            </Prose>
            <div className="pt-2">
              <PrimaryCTA href={ctaHref} external={ctaExternal}>
                {ctaLabel}
              </PrimaryCTA>
            </div>
          </div>
        </Container>
      </Section>

      {children}

      <Section spacing="md" className="border-t border-editorial-rule bg-editorial-callout">
        <Container size="wide">
          <div className="flex flex-col gap-10">
            <SectionHeading as="h2" eyebrow="The full stack">
              The other five agents.
            </SectionHeading>
            <SixAgentGrid highlight={agentSlug} />
          </div>
        </Container>
      </Section>
    </>
  )
}
