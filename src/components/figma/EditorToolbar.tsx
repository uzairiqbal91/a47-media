'use client'

import Link from 'next/link'
import { Button } from '@/components/ui/button'
import {
  ArrowLeft,
  Undo2,
  Redo2,
  Save,
  ImageIcon,
  Trash2,
  Loader2,
  Layers,
  SlidersHorizontal,
  Check,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export interface AspectPreset {
  label: string
  /** Standard pixel width for this format */
  w: number
  /** Standard pixel height for this format */
  h: number
}

/** Standard social media dimensions per format */
export const ASPECT_PRESETS: AspectPreset[] = [
  { label: '9x16', w: 1080, h: 1920 },   // Mobile story / Reel
  { label: '1x1',  w: 1080, h: 1080 },   // Square post
]

interface EditorToolbarProps {
  templateId: string
  templateName: string
  width: number
  height: number
  canUndo: boolean
  canRedo: boolean
  isSaving: boolean
  showLayers: boolean
  showProperties: boolean
  activeFormats: string[]
  onUndo: () => void
  onRedo: () => void
  onSave: () => void
  onDelete: () => void
  onToggleLayers: () => void
  onToggleProperties: () => void
  onToggleFormat: (label: string) => void
}

export function EditorToolbar({
  templateId,
  templateName,
  width,
  height,
  canUndo,
  canRedo,
  isSaving,
  showLayers,
  showProperties,
  activeFormats,
  onUndo,
  onRedo,
  onSave,
  onDelete,
  onToggleLayers,
  onToggleProperties,
  onToggleFormat,
}: EditorToolbarProps) {
  return (
    <div className="h-12 bg-card border-b flex items-center justify-between px-2 sm:px-3 shrink-0">
      {/* Left section: Back + breadcrumb */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
        <Link
          href="/dashboard/templates"
          className="text-muted-foreground hover:text-foreground transition-colors shrink-0 p-1"
        >
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <span className="text-xs sm:text-sm text-muted-foreground truncate max-w-[100px] sm:max-w-[160px]">
          Templates
        </span>
        <span className="text-muted-foreground/40 text-xs">/</span>
        <span className="text-xs sm:text-sm font-medium text-foreground truncate max-w-[100px] sm:max-w-[180px]">
          {templateName}
        </span>
      </div>

      {/* Center: Aspect ratio toggles (like Animm reference) */}
      <div className="flex items-center gap-1">
        {ASPECT_PRESETS.map((preset) => {
          const isActive = activeFormats.includes(preset.label)
          return (
            <button
              key={preset.label}
              onClick={() => onToggleFormat(preset.label)}
              className={cn(
                'flex items-center gap-1 px-2 py-1 rounded-md text-xs font-medium transition-colors',
                isActive
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted'
              )}
            >
              {isActive && <Check className="w-3 h-3" />}
              {preset.label}
            </button>
          )
        })}
      </div>

      {/* Right section: Actions */}
      <div className="flex items-center gap-1">
        {/* Undo/Redo */}
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 hidden sm:inline-flex"
          onClick={onUndo}
          disabled={!canUndo}
          title="Undo (Ctrl+Z)"
        >
          <Undo2 className="w-3.5 h-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 hidden sm:inline-flex"
          onClick={onRedo}
          disabled={!canRedo}
          title="Redo (Ctrl+Shift+Z)"
        >
          <Redo2 className="w-3.5 h-3.5" />
        </Button>

        <div className="w-px h-4 bg-border mx-0.5 hidden sm:block" />

        {/* Panel toggles */}
        <Button
          variant="ghost"
          size="icon"
          className={cn('h-7 w-7', showLayers && 'bg-muted')}
          onClick={onToggleLayers}
          title="Toggle layers panel"
        >
          <Layers className="w-3.5 h-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={cn('h-7 w-7', showProperties && 'bg-muted')}
          onClick={onToggleProperties}
          title="Toggle properties panel"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
        </Button>

        <div className="w-px h-4 bg-border mx-0.5 hidden sm:block" />

        {/* Save */}
        <Button
          variant="outline"
          size="sm"
          className="h-7 gap-1 text-xs"
          onClick={onSave}
          disabled={isSaving}
        >
          {isSaving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
          <span className="hidden md:inline">{isSaving ? 'Saving...' : 'Save'}</span>
        </Button>

        {/* Render */}
        <Link href={`/dashboard/templates/${templateId}/render`} className="hidden sm:block">
          <Button size="sm" className="h-7 gap-1 text-xs">
            <ImageIcon className="w-3 h-3" />
            <span className="hidden md:inline">Render</span>
          </Button>
        </Link>

        {/* Delete */}
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7"
          onClick={onDelete}
          title="Delete template"
        >
          <Trash2 className="w-3 h-3 text-destructive" />
        </Button>
      </div>
    </div>
  )
}
