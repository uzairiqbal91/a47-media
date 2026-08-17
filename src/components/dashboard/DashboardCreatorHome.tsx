'use client'

import { useState } from 'react'
import Link from 'next/link'
import { AudioLines, ImageIcon, Library, Sparkles, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

type CreatorTool = {
  id: 'image' | 'video' | 'voice' | 'library'
  label: string
  description: string
  actionLabel: string
  href: string
  icon: LucideIcon
}

const creatorTools: readonly CreatorTool[] = [
  {
    id: 'image',
    label: 'Image',
    description: 'Create original images for the stories your newsroom is working on.',
    actionLabel: 'Create an image',
    href: '/dashboard/ai-images',
    icon: ImageIcon,
  },
  {
    id: 'video',
    label: 'Video',
    description: 'Turn an idea or a story into a ready-to-publish video.',
    actionLabel: 'Create a video',
    href: '/dashboard/ai-videos',
    icon: Sparkles,
  },
  {
    id: 'voice',
    label: 'Voice',
    description: 'Create a natural voiceover for your next story or video.',
    actionLabel: 'Create a voiceover',
    href: '/dashboard/ai-voice',
    icon: AudioLines,
  },
  {
    id: 'library',
    label: 'Library',
    description: 'Find and reuse the media your newsroom has already created.',
    actionLabel: 'Open the library',
    href: '/dashboard/library',
    icon: Library,
  },
]

function continueLabel(tool: CreatorTool): string {
  if (tool.id === 'library') return 'Media library'
  return `${tool.label} studio`
}

export function DashboardCreatorHome() {
  const [expandedTool, setExpandedTool] = useState<CreatorTool['id'] | null>(null)

  return (
    <div className="mx-auto max-w-5xl py-4 lg:py-10">
      <header className="max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">Creator home</p>
        <h1 className="mt-3 font-display text-3xl font-semibold leading-tight text-foreground lg:text-5xl">
          What would you like to create?
        </h1>
        <p className="mt-4 text-base leading-6 text-muted-foreground">
          Start with the format your story needs, and A47 turns your newsroom idea into a finished media asset.
        </p>
      </header>

      <section aria-label="Creator tools" className="mt-8 grid gap-3 sm:grid-cols-2">
        {creatorTools.map((tool) => {
          const Icon = tool.icon
          const panelId = `creator-tool-${tool.id}`
          const isExpanded = expandedTool === tool.id

          return (
            <div key={tool.id} className="border border-border bg-card">
              <button
                type="button"
                aria-expanded={isExpanded}
                aria-controls={panelId}
                onClick={() => setExpandedTool((current) => current === tool.id ? null : tool.id)}
                className={cn(
                  'flex min-h-11 w-full items-center gap-4 p-5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                  isExpanded && 'bg-accent'
                )}
              >
                <Icon
                  className={cn('h-6 w-6 shrink-0', isExpanded ? 'text-primary' : 'text-muted-foreground')}
                  aria-hidden="true"
                />
                <span className="font-sans text-xl font-medium text-foreground">{tool.label}</span>
              </button>

              {isExpanded && (
                <div id={panelId} className="border-t border-border px-5 pb-5">
                  <p className="pt-4 text-sm leading-6 text-muted-foreground">{tool.description}</p>
                  <Link
                    href={tool.href}
                    className="mt-3 inline-flex min-h-11 items-center px-2 text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    {tool.actionLabel}
                  </Link>
                </div>
              )}
            </div>
          )
        })}
      </section>

      <section aria-labelledby="quick-access" className="mt-12 border-t border-border pt-6">
        <h2 id="quick-access" className="font-display text-2xl font-medium text-foreground">
          Quick access
        </h2>
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
          {creatorTools.map((tool) => (
            <Link
              key={tool.id}
              href={tool.href}
              className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-foreground underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              {continueLabel(tool)}
            </Link>
          ))}
        </div>
      </section>
    </div>
  )
}
