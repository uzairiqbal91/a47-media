'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'

const MODES = [
  { label: 'Image', href: '/dashboard/ai-images' },
  { label: 'Video', href: '/dashboard/ai-videos' },
  { label: 'Voice', href: '/dashboard/ai-voice' },
] as const

export function CreationModeNav() {
  const pathname = usePathname()

  return (
    <nav aria-label="Creation mode" className="border-b border-border bg-background px-4 py-3 sm:px-6">
      <div className="mx-auto flex w-full max-w-6xl items-center gap-3">
        <span className="font-sans text-sm font-medium text-muted-foreground">Create</span>
        <span aria-hidden="true" className="text-muted-foreground">/</span>
        <ul className="flex min-w-0 items-center gap-1">
          {MODES.map(({ label, href }) => {
            const active = pathname === href || pathname?.startsWith(`${href}/`)
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-11 items-center border-b-2 px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    active ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground',
                  )}
                >
                  {label}
                </Link>
              </li>
            )
          })}
        </ul>
      </div>
    </nav>
  )
}
