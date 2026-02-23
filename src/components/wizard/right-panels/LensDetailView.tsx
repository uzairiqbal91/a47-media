'use client'

import React from 'react'
import { motion } from 'motion/react'
import { Dna } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { sectionCardItem } from '@/lib/animations'
import { RightPanelLayout } from './RightPanelLayout'
import { getCardSummary } from '@/lib/lens/types'
import type { WizardLens } from '@/types/wizard'

interface LensDetailViewProps {
  lens: WizardLens
  iconColor?: string
}

/** Section keys in the lens json_payload (6 standard lens sections) */
const LENS_SECTIONS = [
  { key: 'brand_voice', label: 'Brand Voice' },
  { key: 'core_values', label: 'Core Values' },
  { key: 'content_strategy', label: 'Content Strategy' },
  { key: 'formatting_rules', label: 'Formatting Rules' },
  { key: 'content_signals', label: 'Content Signals' },
  { key: 'tone', label: 'Tone' },
] as const

function renderSectionValue(value: unknown): React.ReactNode {
  if (!value) return null
  if (typeof value === 'string') {
    return <p className="text-sm text-foreground leading-relaxed">{value}</p>
  }
  if (Array.isArray(value)) {
    return (
      <ul className="space-y-1">
        {value.map((item, i) => (
          <li key={i} className="text-sm text-foreground flex items-start gap-2">
            <span className="text-primary mt-1">•</span>
            {typeof item === 'string' ? item : JSON.stringify(item)}
          </li>
        ))}
      </ul>
    )
  }
  if (typeof value === 'object') {
    return (
      <div className="space-y-2">
        {Object.entries(value as Record<string, unknown>).map(([k, v]) => (
          <div key={k}>
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-0.5">
              {k.replace(/_/g, ' ')}
            </p>
            {renderSectionValue(v)}
          </div>
        ))}
      </div>
    )
  }
  return <p className="text-sm text-foreground">{String(value)}</p>
}

export const LensDetailView = React.memo(function LensDetailView({
  lens,
  iconColor = '#FF3C51',
}: LensDetailViewProps) {
  const currentVersion = lens.lens_versions?.[0]
  const payload = (currentVersion?.json_payload || {}) as Record<string, unknown>
  const cardSummary = getCardSummary(payload)

  return (
    <RightPanelLayout label="Lens detail">
      {/* Header */}
      <motion.div variants={sectionCardItem} className="flex items-center gap-3">
        <div
          className="w-10 h-10 rounded-xl flex items-center justify-center"
          style={{ backgroundColor: `${iconColor}15` }}
        >
          <Dna className="w-5 h-5" style={{ color: iconColor }} />
        </div>
        <div>
          <h3 className="text-lg font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
            {lens.name}
          </h3>
        </div>
      </motion.div>

      {/* Card summary: audience, tone, topics */}
      {cardSummary && (
        <motion.div variants={sectionCardItem} className="bg-muted/50 rounded-xl p-4 border space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-1">Audience</p>
              <p className="text-sm font-medium text-foreground">{cardSummary.audience}</p>
            </div>
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-1">Tone</p>
              <p className="text-sm font-medium text-foreground">{cardSummary.tone}</p>
            </div>
          </div>
          <div>
            <p className="text-xs font-semibold text-muted-foreground mb-1.5">Topics</p>
            <div className="flex flex-wrap gap-1.5">
              {cardSummary.topics.map((topic) => (
                <Badge key={topic} variant="secondary" className="text-xs">
                  {topic}
                </Badge>
              ))}
            </div>
          </div>
          <div>
            <p className="text-xs font-semibold text-muted-foreground mb-1">Summary</p>
            <p className="text-sm text-foreground leading-relaxed">{cardSummary.summary}</p>
          </div>
        </motion.div>
      )}

      {/* Lens sections from json_payload */}
      {LENS_SECTIONS.map(({ key, label }) => {
        const sectionData = payload[key]
        if (!sectionData) return null

        return (
          <motion.div key={key} variants={sectionCardItem} className="border rounded-xl p-4">
            <h4 className="text-sm font-bold text-foreground mb-2 font-['Saira_Semi_Condensed',sans-serif]">
              {label}
            </h4>
            {renderSectionValue(sectionData)}
          </motion.div>
        )
      })}
    </RightPanelLayout>
  )
})
