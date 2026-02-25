'use client'

import React from 'react'
import { motion } from 'motion/react'
import { Separator } from '@/components/ui/separator'
import { sectionCardItem } from '@/lib/animations'
import { RightPanelLayout } from './RightPanelLayout'
import {
  StoryboardSectionView,
  type StoryboardSectionData,
} from './StoryboardSectionView'

interface SectionEntry {
  id: string
  label: string
  editable: boolean
  data: StoryboardSectionData
}

interface StoryboardFullViewProps {
  sections: SectionEntry[]
  editingSectionId: string | null
  onStartEdit: (sectionId: string) => void
  onCancelEdit: () => void
  onSaveEdit: () => void
  onUpdateField: (sectionId: string, path: string, value: unknown) => void
  storyboardImages?: Record<string, string>
  isImagePolling?: boolean
}

export const StoryboardFullView = React.memo(function StoryboardFullView({
  sections,
  editingSectionId,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onUpdateField,
  storyboardImages,
  isImagePolling,
}: StoryboardFullViewProps) {
  return (
    <RightPanelLayout label="Storyboard">
      {sections.map((section, index) => (
        <motion.div key={section.id} variants={sectionCardItem}>
          <div id={`storyboard-${section.id}`}>
            <StoryboardSectionView
              section={section.data}
              sectionId={section.id}
              sectionTitle={section.label}
              isEditing={editingSectionId === section.id}
              canEdit={section.editable}
              onStartEdit={() => onStartEdit(section.id)}
              onCancelEdit={onCancelEdit}
              onSaveEdit={onSaveEdit}
              onUpdateField={(path, value) => onUpdateField(section.id, path, value)}
              storyboardImages={storyboardImages}
              isImagePolling={isImagePolling}
            />
          </div>
          {index < sections.length - 1 && <Separator className="my-4" />}
        </motion.div>
      ))}
    </RightPanelLayout>
  )
})
