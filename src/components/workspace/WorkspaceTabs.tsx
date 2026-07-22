'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'

interface WorkspaceTabsProps {
  workspaceId: string
}

const TABS = [
  { label: 'Chat + Feed', href: '' },
  { label: 'Content Library', href: '/library' },
  { label: 'Brand Setup', href: '/brand' },
  { label: 'Automations', href: '/automations' },
  { label: 'Connectors', href: '/connectors' },
  { label: 'Agent Config', href: '/config' },
]

export function WorkspaceTabs({ workspaceId }: WorkspaceTabsProps) {
  const pathname = usePathname()
  const basePath = `/w/${workspaceId}`

  return (
    <div className="flex gap-0 border-b border-black/10 bg-card px-8 flex-shrink-0">
      {TABS.map((tab) => {
        const tabHref = `${basePath}${tab.href}`
        const isActive =
          tab.href === ''
            ? pathname === basePath
            : pathname?.startsWith(tabHref)

        return (
          <Link
            key={tab.label}
            href={tabHref}
            className={cn(
              'px-5 py-3 text-[13px] font-medium border-b-2 transition-colors',
              isActive
                ? 'text-primary border-primary font-semibold'
                : 'text-muted-foreground border-transparent hover:text-foreground'
            )}
          >
            {tab.label}
          </Link>
        )
      })}
    </div>
  )
}
