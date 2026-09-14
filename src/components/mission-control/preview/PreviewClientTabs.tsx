'use client'

import { useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { BottomSheet } from '@/components/dashboard/BottomSheet'
import { previewTabHref } from '@/lib/mission-control/preview/fixtures'
import type { PreviewClientSlug } from '@/lib/mission-control/preview/types'
import { cn } from '@/lib/utils'
import { usePreviewDialogFocus } from './usePreviewDialogFocus'

export const PREVIEW_TABS = [
  { id: 'today', label: 'Today', suffix: '' },
  { id: 'chat', label: 'Agent Chat', suffix: '/chat' },
  { id: 'content', label: 'Content', suffix: '/content' },
  { id: 'brand', label: 'Brand', suffix: '/brand' },
  { id: 'automations', label: 'Automations', suffix: '/automations' },
  { id: 'connectors', label: 'Connectors', suffix: '/connectors' },
] as const

export function PreviewClientTabs({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  const dialogFocus = usePreviewDialogFocus()
  const pathname = usePathname()
  const [setupOpen, setSetupOpen] = useState(false)
  const isActive = (tab: (typeof PREVIEW_TABS)[number]) => {
    const href = previewTabHref(clientSlug, tab.id)
    return pathname === href || (tab.id !== 'today' && Boolean(pathname?.startsWith(`${href}/`)))
  }
  const setupActive = PREVIEW_TABS.slice(3).some(isActive)

  return (
    <>
      <nav aria-label="Client tabs" className="hidden gap-1 border-b border-border lg:flex">
        {PREVIEW_TABS.map((tab) => (
          <Link
            key={tab.id}
            href={previewTabHref(clientSlug, tab.id)}
            aria-current={isActive(tab) ? 'page' : undefined}
            className={cn('flex min-h-11 items-center border-b-2 px-5 py-3 text-sm font-medium transition-colors', isActive(tab) ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}
          >
            {tab.label}
          </Link>
        ))}
      </nav>
      <nav aria-label="Mobile client tabs" className="flex items-center gap-2 lg:hidden">
        <div className="flex min-w-0 flex-1 rounded-full border border-border bg-card p-0.5">
          {PREVIEW_TABS.slice(0, 3).map((tab) => (
            <Link
              key={tab.id}
              href={previewTabHref(clientSlug, tab.id)}
              aria-current={isActive(tab) ? 'page' : undefined}
              className={cn('flex min-h-11 flex-1 items-center justify-center rounded-full px-2 text-xs font-semibold', isActive(tab) ? 'bg-primary text-primary-foreground' : 'text-muted-foreground')}
            >
              {tab.label}
            </Link>
          ))}
        </div>
        <button
          type="button"
          aria-expanded={setupOpen}
          aria-haspopup="dialog"
          onClick={() => setSetupOpen(true)}
          className={cn('min-h-11 rounded-xl border px-3 text-xs font-semibold', setupActive ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground')}
        >
          Setup
        </button>
      </nav>
      <BottomSheet {...dialogFocus} open={setupOpen} onOpenChange={setSetupOpen} title="Setup" description="Brand, automations, and connected accounts for this client.">
        {PREVIEW_TABS.slice(3).map((tab) => (
          <Link
            key={tab.id}
            href={previewTabHref(clientSlug, tab.id)}
            aria-current={isActive(tab) ? 'page' : undefined}
            onClick={() => setSetupOpen(false)}
            className={cn('flex min-h-11 items-center border-b border-border py-3 text-sm font-medium last:border-0', isActive(tab) ? 'text-primary' : 'text-foreground')}
          >
            {tab.label}
          </Link>
        ))}
      </BottomSheet>
    </>
  )
}
