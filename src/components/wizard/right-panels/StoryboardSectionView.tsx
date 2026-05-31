'use client'

/* eslint-disable @typescript-eslint/no-explicit-any */
import React from 'react'
import { motion } from 'motion/react'
import { Button } from '@/components/ui/button'
import { sectionCardStagger, sectionCardItem } from '@/lib/animations'
import type { StoryboardSectionData } from './storyboard-sections/types'
import { VideoActSection } from './storyboard-sections/VideoActSection'
import { AudioSegmentSection } from './storyboard-sections/AudioSegmentSection'
import { TextIntroSection, TextBodySection, TextConclusionSection } from './storyboard-sections/TextSections'
import { GraphicSlideSection } from './storyboard-sections/GraphicSlideSection'
import {
  SummarySection,
  ListSection,
  VisualHierarchySection,
  DesignSpecsSection,
  SupplementarySection,
} from './storyboard-sections/StaticSections'

// Re-exported for existing consumers (Step5ReviewStoryboard, StoryboardFullView)
export type { StoryboardSectionData } from './storyboard-sections/types'

interface StoryboardSectionViewProps {
  section: StoryboardSectionData
  sectionId?: string
  sectionTitle: string
  isEditing: boolean
  canEdit: boolean
  onStartEdit: () => void
  onCancelEdit: () => void
  onSaveEdit: () => void
  onUpdateField: (path: string, value: any) => void
  storyboardImages?: Record<string, string>
  isImagePolling?: boolean
}

export const StoryboardSectionView = React.memo(function StoryboardSectionView({
  section,
  sectionTitle,
  isEditing,
  canEdit,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onUpdateField,
  storyboardImages,
  isImagePolling,
}: StoryboardSectionViewProps) {
  function renderContent() {
    switch (section.type) {
      case 'summary':
        return (
          <SummarySection
            angleName={section.angleName}
            frameworkName={section.frameworkName}
            formatName={section.formatName}
            formatType={section.formatType}
            frameworkRationale={section.frameworkRationale}
          />
        )
      case 'list':
        return <ListSection items={section.items} />
      case 'video-act':
        return (
          <VideoActSection
            act={section.act}
            actIndex={section.actIndex}
            isEditing={isEditing}
            onUpdateField={onUpdateField}
            images={storyboardImages}
            polling={isImagePolling}
          />
        )
      case 'audio-segment':
        return <AudioSegmentSection segment={section.segment} isEditing={isEditing} onUpdateField={onUpdateField} />
      case 'text-intro':
        return <TextIntroSection intro={section.intro} isEditing={isEditing} onUpdateField={onUpdateField} />
      case 'text-section':
        return <TextBodySection section={section.section} isEditing={isEditing} onUpdateField={onUpdateField} />
      case 'text-conclusion':
        return <TextConclusionSection conclusion={section.conclusion} isEditing={isEditing} onUpdateField={onUpdateField} />
      case 'graphic-slide':
        return <GraphicSlideSection slide={section.slide} isEditing={isEditing} onUpdateField={onUpdateField} />
      case 'supplementary':
        return <SupplementarySection variant={section.variant} items={section.items} />
      case 'visual-hierarchy':
        return <VisualHierarchySection hierarchy={section.hierarchy} />
      case 'design-specs':
        return <DesignSpecsSection specs={section.specs} />
      default:
        return null
    }
  }

  return (
    <div className="p-6" role="region" aria-label={`Storyboard section: ${sectionTitle}`}>
      <motion.div variants={sectionCardStagger} initial="hidden" animate="visible" className="space-y-5">
        {/* Header with Edit button */}
        <motion.div variants={sectionCardItem} className="flex items-center justify-between">
          <h3 className="text-lg font-bold text-foreground font-display">
            {sectionTitle}
          </h3>
          {canEdit && !isEditing && (
            <Button variant="outline" size="sm" onClick={onStartEdit}>
              <svg className="w-3.5 h-3.5 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
              </svg>
              Edit
            </Button>
          )}
        </motion.div>

        {/* Content */}
        <motion.div variants={sectionCardItem}>
          {renderContent()}
        </motion.div>

        {/* Save/Cancel for editing */}
        {isEditing && (
          <motion.div variants={sectionCardItem} className="flex items-center gap-3 pt-4 border-t">
            <Button variant="default" size="sm" onClick={onSaveEdit}>
              Save Changes
            </Button>
            <Button variant="ghost" size="sm" onClick={onCancelEdit}>
              Cancel
            </Button>
          </motion.div>
        )}

      </motion.div>
    </div>
  )
})
