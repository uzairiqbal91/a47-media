'use client'

import { useId, useState, type ReactNode } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/**
 * ENG-1892 — on a phone the Ads page's filters hide behind a "Filters" button so the list shows on
 * the first screen. From the `md` breakpoint up they always show and the button is hidden.
 */
export function AdFiltersToggle({ activeCount, children }: { activeCount: number; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11 md:hidden"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
      >
        <SlidersHorizontal className="size-4" aria-hidden="true" />
        Filters{activeCount > 0 ? ` (${activeCount})` : ''}
      </Button>
      <div id={id} className={cn(open ? 'block' : 'hidden', 'md:block')}>
        {children}
      </div>
    </div>
  )
}
