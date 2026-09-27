'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'

const MODES = [
  { label: 'Image', href: '/dashboard/ai-images' },
  { label: 'Video', href: '/dashboard/ai-videos' },
  { label: 'Power', href: '/dashboard/power-studio' },
  { label: 'Audio', href: '/dashboard/ai-audio' },
] as const

export function CreationModeNav() {
  const pathname = usePathname()

  return (
    <header className="mb-3 flex min-h-14 items-center gap-4 lg:gap-8">
      <h1 className="shrink-0 text-2xl font-semibold tracking-[-0.025em] text-foreground lg:text-[2rem]">
        Create
      </h1>
      <nav aria-label="Creation mode" className="min-w-0 overflow-x-auto">
        <ul className="flex min-w-max items-center gap-1">
          {MODES.map(({ label, href }) => {
            const active = pathname === href || pathname?.startsWith(`${href}/`)
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-11 items-center rounded-full px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                  )}
                >
                  {label}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
    </header>
  )
}
