import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { AGENTS } from './constants'
import { AgentMark } from './AgentMark'

type Props = {
  className?: string
  /** When true, the current agent is rendered without a card link. */
  highlight?: (typeof AGENTS)[number]['slug']
}

// Agents that keep a standalone deep page. The other four (Pulse, Canvas, Studio,
// Press) are explained in the hub's pipeline, so their cards are display-only.
const DEEP = new Set(['verify', 'editorial'])

// §6.7 Six-agent grid. 3×2 desktop, 2×3 tablet, 1×6 mobile.
export function SixAgentGrid({ className, highlight }: Props) {
  return (
    <ul
      className={cn(
        'grid grid-cols-1 gap-px overflow-hidden border border-editorial-rule bg-editorial-rule sm:grid-cols-2 lg:grid-cols-3',
        className,
      )}
    >
      {AGENTS.map((agent) => {
        const isLink = DEEP.has(agent.slug) && highlight !== agent.slug
        const Wrapper = isLink ? Link : 'div'
        const wrapperProps = isLink
          ? { href: `/how-it-works/${agent.slug}` as const }
          : {}

        return (
          <li key={agent.slug} className="bg-editorial-bg">
            <Wrapper
              {...(wrapperProps as { href: string })}
              className={cn(
                'group flex h-full flex-col gap-4 p-8 transition-colors duration-300 sm:p-10',
                isLink && 'hover:bg-editorial-callout',
              )}
            >
              <AgentMark slug={agent.slug} name={agent.name} />
              <h3 className="font-editorial-serif text-3xl font-medium text-editorial-ink">
                {agent.name}
              </h3>
              <p className="font-editorial-sans text-base leading-relaxed text-editorial-ink/85">
                {agent.blurb}
              </p>
              {isLink && (
                <span className="mt-auto inline-flex items-center gap-1.5 pt-2 font-editorial-sans text-sm font-medium text-editorial-rust">
                  Read about {agent.name}
                  <ArrowRight
                    size={14}
                    className="transition-transform duration-150 group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </span>
              )}
            </Wrapper>
          </li>
        )
      })}
    </ul>
  )
}
