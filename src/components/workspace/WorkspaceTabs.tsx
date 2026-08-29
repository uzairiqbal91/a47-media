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
    /*
      ENG-436 R22 — the six tabs do not fit a phone, so the STRIP scrolls sideways rather than the
      page. `overflow-x-auto` on the strip is what keeps the no-horizontal-page-scroll rule honest;
      `whitespace-nowrap` stops the labels wrapping into a two-line strip instead of scrolling.
      Release 2 owns the tab CONTENT on a phone; this is chrome only.
    */
    <div className="flex gap-0 overflow-x-auto whitespace-nowrap border-b border-black/10 bg-card px-4 lg:px-8 flex-shrink-0 no-scrollbar">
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
              // `shrink-0` so the tabs keep their width and the strip scrolls, rather than the
              // flex row squeezing six labels into an unreadable phone-width smear.
              // `min-h-[44px]` is the §14 touch target.
              'shrink-0 flex items-center min-h-[44px] px-4 lg:px-5 py-3 text-[13px] font-medium border-b-2 transition-colors',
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
