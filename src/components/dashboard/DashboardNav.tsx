'use client'

import { NavSheetContent } from '@/components/dashboard/NavSheetContent'

interface DashboardNavProps {
  isStaff?: boolean
}

export function DashboardNav({ isStaff = false }: DashboardNavProps) {
  return (
    <aside
      className="fixed inset-y-0 left-0 z-40 hidden w-36 flex-col border-r border-border bg-card xl:w-40 lg:flex"
    >
      <NavSheetContent isStaff={isStaff} />
    </aside>
  )
}
