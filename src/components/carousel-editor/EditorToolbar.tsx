'use client'

import React from 'react'
import { RotateCcw, Save, Loader2 } from 'lucide-react'

interface EditorToolbarProps {
  onReset: () => void
  onSave: () => void
  isModified: boolean
  isEndSlide: boolean
  hasAnyModifications: boolean
  isSaving: boolean
}

export const EditorToolbar = React.memo(function EditorToolbar({
  onReset,
  onSave,
  isModified,
  isEndSlide,
  hasAnyModifications,
  isSaving,
}: EditorToolbarProps) {
  return (
    <div className="flex items-center justify-between px-4 py-2 border-t bg-white/80 backdrop-blur-sm flex-shrink-0">
      <div className="flex items-center gap-2">
        {isEndSlide && (
          <span className="text-xs bg-muted text-muted-foreground px-2 py-1 rounded">
            End Slide — no editable text
          </span>
        )}
      </div>
      <div className="flex items-center gap-3">
        <button
          onClick={onReset}
          disabled={!isModified}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Slide
        </button>
        <button
          onClick={onSave}
          disabled={!hasAnyModifications || isSaving}
          className="inline-flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium text-white bg-primary hover:bg-primary/90 rounded-lg disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
        >
          {isSaving ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Saving...
            </>
          ) : (
            <>
              <Save className="w-3.5 h-3.5" />
              Save All Changes
            </>
          )}
        </button>
      </div>
    </div>
  )
})
