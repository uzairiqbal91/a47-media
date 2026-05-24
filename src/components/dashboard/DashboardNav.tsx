'use client'

import { useState, useRef, useCallback } from 'react'
import { cn } from '@/lib/utils'
import { NavSheetContent } from '@/components/dashboard/NavSheetContent'

interface DashboardNavProps {
  isUnlocked?: boolean
  isStaff?: boolean
}

export function DashboardNav({ isUnlocked = false, isStaff = false }: DashboardNavProps) {
  const [expanded, setExpanded] = useState(false)
  const expandTimer = useRef<NodeJS.Timeout | null>(null)
  const collapseTimer = useRef<NodeJS.Timeout | null>(null)

  const handleMouseEnter = useCallback(() => {
    if (collapseTimer.current) clearTimeout(collapseTimer.current)
    expandTimer.current = setTimeout(() => setExpanded(true), 250)
  }, [])

  const handleMouseLeave = useCallback(() => {
    if (expandTimer.current) clearTimeout(expandTimer.current)
    collapseTimer.current = setTimeout(() => setExpanded(false), 150)
  }, [])

  return (
    <aside
      aria-expanded={expanded}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={cn(
        'hidden lg:flex fixed inset-y-0 left-0 z-40 flex-col',
        'bg-secondary border-r border-sidebar-border transition-[width] duration-300 ease-in-out',
        expanded ? 'w-[280px]' : 'w-20'
      )}
    >
      <NavSheetContent showLabels={expanded} isUnlocked={isUnlocked} isStaff={isStaff} />
    </aside>
  )
}
