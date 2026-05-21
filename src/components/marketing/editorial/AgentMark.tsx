import { cn } from '@/lib/utils'

export interface AgentMarkProps {
  /** Agent slug — drives the canonical icon `/marketing/agents/${slug}.svg`. */
  slug: string
  name: string
  className?: string
}

/**
 * The six-agent identity mark: the canonical single-colour line icon for each agent.
 * Static SVG; the card it sits in (a `group` link) provides the hover affordance, so
 * the mark only does a subtle scale on hover. Replaces the earlier full-colour PNG
 * marks + hover-video crossfade.
 */
export function AgentMark({ slug, name, className }: AgentMarkProps) {
  return (
    <div
      className={cn(
        'relative aspect-square w-16 transition-transform duration-300 group-hover:scale-105',
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/marketing/agents/${slug}.svg`}
        alt={`${name} agent mark`}
        className="absolute inset-0 h-full w-full object-contain"
        loading="lazy"
        decoding="async"
      />
    </div>
  )
}
