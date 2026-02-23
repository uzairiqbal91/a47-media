'use client'

import type { ReactNode } from 'react'
import { motion } from 'motion/react'
import { sectionCardStagger } from '@/lib/animations'

interface Props {
  label: string
  children: ReactNode
}

export function RightPanelLayout({ label, children }: Props) {
  return (
    <div className="p-6" role="region" aria-label={label}>
      <motion.div variants={sectionCardStagger} initial="hidden" animate="visible" className="space-y-5">
        {children}
      </motion.div>
    </div>
  )
}
