import Image from 'next/image'
import Link from 'next/link'
import { AudioLines, ImageIcon, Library, Sparkles, type LucideIcon } from 'lucide-react'

type CreatorTool = {
  label: string
  description: string
  href: string
  icon: LucideIcon
  preview: string
}

const creatorTools: readonly CreatorTool[] = [
  {
    label: 'Image',
    description: 'Create original images for the stories your newsroom is working on.',
    href: '/dashboard/ai-images',
    icon: ImageIcon,
    preview: '/dashboard/creator-home/trade-routes-redraw.webp',
  },
  {
    label: 'Video',
    description: 'Turn an idea or a story into a ready-to-publish video.',
    href: '/dashboard/ai-videos',
    icon: Sparkles,
    preview: '/dashboard/creator-home/city-in-motion.webp',
  },
  {
    label: 'Voice',
    description: 'Create a natural voiceover for your next story or video.',
    href: '/dashboard/ai-voice',
    icon: AudioLines,
    preview: '/dashboard/creator-home/markets-in-three-minutes.webp',
  },
  {
    label: 'Library',
    description: 'Find and reuse the media your newsroom has already created.',
    href: '/dashboard/library',
    icon: Library,
    preview: '/dashboard/creator-home/one-newsroom-every-format.webp',
  },
]

export function DashboardCreatorHome() {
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
          return (
            <Link
              key={tool.href}
              href={tool.href}
              aria-label={tool.label}
              className="group relative isolate min-h-52 overflow-hidden border border-border bg-card p-5 transition-colors hover:border-foreground/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
            >
              <Image
                data-hover-preview
                src={tool.preview}
                alt=""
                fill
                sizes="(min-width: 640px) 50vw, 100vw"
                className="-z-10 scale-[1.02] object-cover opacity-0 transition-[opacity,transform] duration-500 group-hover:scale-100 group-hover:opacity-20 group-focus-visible:scale-100 group-focus-visible:opacity-20"
              />
              <Icon className="h-6 w-6 text-muted-foreground transition-colors group-hover:text-primary group-focus-visible:text-primary" aria-hidden="true" />
              <span className="mt-4 block font-sans text-xl font-medium text-foreground">{tool.label}</span>
              <span className="mt-2 block max-w-md text-sm leading-6 text-muted-foreground">{tool.description}</span>
            </Link>
          )
        })}
      </section>
    </div>
  )
}
