'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { CreatorPageHeader } from '@/components/dashboard/CreatorPageHeader'

const MODES = [
  { label: 'Image', href: '/dashboard/ai-images' },
  { label: 'Video', href: '/dashboard/ai-videos' },
  { label: 'Voice', href: '/dashboard/ai-voice' },
] as const

export function CreationModeNav() {
  const pathname = usePathname()

  return (
    <CreatorPageHeader title="Create">
      <nav aria-label="Creation mode" className="-mx-1 overflow-x-auto border-b border-border px-1">
        <ul className="flex min-w-max items-center gap-1">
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
      </nav>
    </CreatorPageHeader>
  )
}
