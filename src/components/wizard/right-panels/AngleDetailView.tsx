'use client'

import React from 'react'
import { motion } from 'motion/react'
import { sectionCardStagger, sectionCardItem, tagStaggerContainer, tagStaggerChip } from '@/lib/animations'

interface AngleDetailViewProps {
  angle: any
}

export const AngleDetailView = React.memo(function AngleDetailView({ angle }: AngleDetailViewProps) {
  return (
    <div className="p-6" role="region" aria-label={`Angle details: ${angle.angle_title || angle.title}`}>
      <motion.div variants={sectionCardStagger} initial="hidden" animate="visible" className="space-y-5">
        {/* Title + Type Badge */}
        <motion.div variants={sectionCardItem}>
          <div className="flex items-start justify-between gap-3 mb-2">
            <h3 className="text-xl font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground">
              {angle.angle_title || angle.title}
            </h3>
            <div className="flex items-center gap-2 flex-shrink-0">
              {angle.is_recommended && (
                <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-gradient-to-r from-primary to-teal-600 text-white">
                  Recommended
                </span>
              )}
              {angle.angle_type && (
                <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-600">
                  {angle.angle_type}
                </span>
              )}
            </div>
          </div>
        </motion.div>

        {/* Thesis */}
        <motion.div variants={sectionCardItem}>
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 font-['Montserrat',sans-serif]">
            Thesis
          </h4>
          <p className="text-foreground leading-relaxed font-['Montserrat',sans-serif]">
            {angle.one_sentence_thesis || angle.description}
          </p>
        </motion.div>

        {/* Engagement + Lens Alignment Badges */}
        <motion.div variants={tagStaggerContainer} initial="hidden" animate="visible" className="flex flex-wrap gap-3">
          {angle.engagement_potential && (
            <motion.div
              variants={tagStaggerChip}
              className={`
                inline-flex items-start gap-2 px-4 py-3 rounded-xl border text-sm
                ${angle.engagement_potential.level === 'high'
                  ? 'bg-green-50 border-green-200 text-green-900'
                  : angle.engagement_potential.level === 'medium'
                  ? 'bg-yellow-50 border-yellow-200 text-yellow-900'
                  : 'bg-muted/50 border text-foreground'
                }
              `}
            >
              <span className="font-bold mt-0.5">
                {angle.engagement_potential.level === 'high' ? '🟢' :
                 angle.engagement_potential.level === 'medium' ? '🟡' : '⚪'}
              </span>
              <div className="flex-1">
                <div className="font-semibold capitalize">{angle.engagement_potential.level} engagement</div>
                <div className="text-xs opacity-90 mt-0.5">{angle.engagement_potential.reason}</div>
              </div>
            </motion.div>
          )}

          {angle.lens_alignment && (
            <motion.div
              variants={tagStaggerChip}
              className={`
                inline-flex items-start gap-2 px-4 py-3 rounded-xl border text-sm
                ${angle.lens_alignment.score === 'strong'
                  ? 'bg-teal-50 border-teal-200 text-teal-900'
                  : angle.lens_alignment.score === 'moderate'
                  ? 'bg-blue-50 border-blue-200 text-blue-900'
                  : 'bg-muted/50 border text-foreground'
                }
              `}
            >
              <span className="font-bold mt-0.5">
                {angle.lens_alignment.score === 'strong' ? '✅' :
                 angle.lens_alignment.score === 'moderate' ? '⚠️' : '❓'}
              </span>
              <div className="flex-1">
                <div className="font-semibold capitalize">{angle.lens_alignment.score} brand fit</div>
                <div className="text-xs opacity-90 mt-0.5">{angle.lens_alignment.note}</div>
              </div>
            </motion.div>
          )}
        </motion.div>

        {/* Key Focus Areas */}
        {angle.key_focus && angle.key_focus.length > 0 && (
          <motion.div variants={sectionCardItem} className="bg-muted/50 rounded-xl p-5 border">
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 font-['Montserrat',sans-serif]">
              Key Focus Areas
            </h4>
            <ul className="space-y-2">
              {angle.key_focus.map((focus: string, i: number) => (
                <li key={i} className="text-sm text-foreground flex items-start gap-2 font-['Montserrat',sans-serif]">
                  <span className="text-primary mt-0.5">•</span>
                  <span>{focus}</span>
                </li>
              ))}
            </ul>
          </motion.div>
        )}

        {/* Rationale */}
        {(angle.rationale || angle.creator_voice_frame) && (
          <motion.div variants={sectionCardItem} className="bg-muted/50 rounded-xl p-5 border">
            <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3 font-['Montserrat',sans-serif]">
              Why This Works
            </h4>
            <p className="text-sm text-foreground leading-relaxed font-['Montserrat',sans-serif]">
              {angle.rationale || angle.creator_voice_frame?.stance_flavor}
            </p>
          </motion.div>
        )}
      </motion.div>
    </div>
  )
})
