'use client'

import React from 'react'
import { motion } from 'motion/react'
import { getCardSummary } from '@/lib/lens/types'
import { sectionCardStagger, sectionCardItem } from '@/lib/animations'
import type { WizardArticle, WizardLens, WizardFormatSpec } from '@/types/wizard'

interface RecipeCardProps {
  article: WizardArticle | null
  lens: WizardLens | null
  format: WizardFormatSpec | null
}

export const RecipeCard = React.memo(function RecipeCard({
  article,
  lens,
  format,
}: RecipeCardProps) {
  const lensCardSummary = lens ? getCardSummary(lens.lens_versions?.[0]?.json_payload) : null

  return (
    <div className="p-6" role="region" aria-label="Content recipe summary">
      <motion.div variants={sectionCardStagger} initial="hidden" animate="visible" className="space-y-4">
        {/* Article Section */}
        <motion.div variants={sectionCardItem} className="bg-muted/50 rounded-xl p-4 border">
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 font-['Montserrat',sans-serif]">
            Article
          </h4>
          {article ? (
            <div>
              <div className="flex items-start gap-2 mb-1">
                <h5 className="text-sm font-bold text-foreground line-clamp-2 font-['Saira_Semi_Condensed',sans-serif]">
                  {article.title}
                </h5>
              </div>
              <p className="text-xs text-muted-foreground line-clamp-2 mb-2 font-['Montserrat',sans-serif]">
                {article.summary || article.blurb}
              </p>
              <div className="flex items-center gap-2">
                {article.category && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-primary/10 text-primary">
                    {article.category}
                  </span>
                )}
                {article['Geo region'] && (
                  <span className="text-[10px] text-muted-foreground">
                    {article['Geo region']}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground italic font-['Montserrat',sans-serif]">
              Select an article to begin
            </p>
          )}
        </motion.div>

        {/* Lens Section */}
        <motion.div variants={sectionCardItem} className="bg-muted/50 rounded-xl p-4 border">
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 font-['Montserrat',sans-serif]">
            House Lens
          </h4>
          {lens ? (
            <div>
              <h5 className="text-sm font-bold text-foreground mb-1 font-['Saira_Semi_Condensed',sans-serif]">
                {lens.name}
              </h5>
              {lensCardSummary && (
                <>
                  <p className="text-xs text-muted-foreground mb-2 font-['Montserrat',sans-serif]">
                    {lensCardSummary.summary}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-teal-50 text-teal-700">
                      {lensCardSummary.tone}
                    </span>
                    {lensCardSummary.topics.slice(0, 2).map((topic, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-600"
                      >
                        {topic}
                      </span>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground italic font-['Montserrat',sans-serif]">
              Select a lens to apply brand voice
            </p>
          )}
        </motion.div>

        {/* Format Section */}
        <motion.div variants={sectionCardItem} className="bg-muted/50 rounded-xl p-4 border">
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2 font-['Montserrat',sans-serif]">
            Output Format
          </h4>
          {format ? (
            <div>
              <div className="flex items-center gap-2 mb-1">
                <h5 className="text-sm font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
                  {format.spec_name}
                </h5>
                {format.format && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-purple-50 text-purple-600 capitalize">
                    {format.format}
                  </span>
                )}
              </div>
              {format.spec_details && (() => {
                const details = format.spec_details as { target_duration_seconds?: number; target_word_count?: number; num_slides?: number }
                return (
                  <div className="flex flex-wrap gap-2 text-[10px] text-muted-foreground font-['Montserrat',sans-serif]">
                    {details.target_duration_seconds && (
                      <span>{Math.round(details.target_duration_seconds / 60)} min</span>
                    )}
                    {details.target_word_count && (
                      <span>{details.target_word_count} words</span>
                    )}
                    {details.num_slides && (
                      <span>{details.num_slides} slides</span>
                    )}
                  </div>
                )
              })()}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground italic font-['Montserrat',sans-serif]">
              Choose an output format
            </p>
          )}
        </motion.div>
      </motion.div>
    </div>
  )
})
