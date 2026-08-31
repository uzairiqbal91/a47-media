'use client'

import { NavSheetContent } from '@/components/dashboard/NavSheetContent'

export function DashboardNav() {
  return (
    <aside
      className="fixed inset-y-0 left-0 z-40 hidden w-40 flex-col border-r border-border bg-card lg:flex"
    >
      <NavSheetContent />
    </aside>
  )
}
