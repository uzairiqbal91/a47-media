'use client'

import Link from 'next/link'
import { ArrowLeft, ChevronLeft, ChevronRight, Undo2, Redo2, Layers, SlidersHorizontal, Download, Save } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { FormatPreset } from '@/lib/figma/format-presets'

interface CarouselEditorToolbarProps {
  runId: string
  slideIndex: number
  totalSlides: number
  canvasWidth: number
  canvasHeight: number
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onPrevSlide: () => void
  onNextSlide: () => void
  showLayers: boolean
  showProperties: boolean
  onToggleLayers: () => void
  onToggleProperties: () => void
  formats: FormatPreset[]
  selectedFormatId: string
  onFormatChange: (id: string) => void
  onDownloadSlide: () => void
  onDownloadAll: () => void
  onSave: () => void
  isSaving: boolean
  isDownloading: boolean
}

export function CarouselEditorToolbar({
  runId,
  slideIndex,
  totalSlides,
  canvasWidth,
  canvasHeight,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onPrevSlide,
  onNextSlide,
  showLayers,
  showProperties,
  onToggleLayers,
  onToggleProperties,
  formats,
  selectedFormatId,
  onFormatChange,
  onDownloadSlide,
  onDownloadAll,
  onSave,
  isSaving,
  isDownloading,
}: CarouselEditorToolbarProps) {
  const btnClass = 'p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors disabled:opacity-40 disabled:cursor-not-allowed'

  return (
    <div className="h-11 border-b bg-card flex items-center px-3 gap-2 shrink-0">
      {/* Left: Back + Slide Nav */}
      <Link
        href={`/dashboard`}
        className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors shrink-0"
      >
        <ArrowLeft className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Back</span>
      </Link>

      <div className="w-px h-5 bg-border mx-1 hidden sm:block" />

      {/* Slide navigation */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          onClick={onPrevSlide}
          disabled={slideIndex === 0}
          className={btnClass}
          title="Previous slide"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="text-xs font-medium text-foreground min-w-[70px] text-center">
          Slide {slideIndex + 1} / {totalSlides}
        </span>
        <button
          onClick={onNextSlide}
          disabled={slideIndex >= totalSlides - 1}
          className={btnClass}
          title="Next slide"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      <div className="w-px h-5 bg-border mx-1 hidden sm:block" />

      {/* Dimensions */}
      <span className="text-[10px] text-muted-foreground font-mono hidden md:block">
        {canvasWidth} x {canvasHeight}
      </span>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Undo / Redo */}
      <div className="flex items-center gap-0.5 hidden sm:flex">
        <button onClick={onUndo} disabled={!canUndo} className={btnClass} title="Undo (Ctrl+Z)">
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button onClick={onRedo} disabled={!canRedo} className={btnClass} title="Redo (Ctrl+Shift+Z)">
          <Redo2 className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="w-px h-5 bg-border mx-1 hidden sm:block" />

      {/* Panel toggles */}
      <button
        onClick={onToggleLayers}
        className={cn(btnClass, showLayers && 'bg-primary/10 text-primary')}
        title="Toggle layers panel"
      >
        <Layers className="w-3.5 h-3.5" />
      </button>
      <button
        onClick={onToggleProperties}
        className={cn(btnClass, showProperties && 'bg-primary/10 text-primary')}
        title="Toggle properties panel"
      >
        <SlidersHorizontal className="w-3.5 h-3.5" />
      </button>

      <div className="w-px h-5 bg-border mx-1" />

      {/* Format dropdown */}
      <select
        value={selectedFormatId}
        onChange={(e) => onFormatChange(e.target.value)}
        className="text-xs border rounded-md px-2 py-1 bg-background text-foreground focus:outline-none focus:ring-2 focus:ring-ring hidden sm:block max-w-[140px]"
      >
        {formats.map(f => (
          <option key={f.id} value={f.id}>{f.label}</option>
        ))}
      </select>

      {/* Download buttons */}
      <button
        disabled={isDownloading}
        className={cn(btnClass, 'flex items-center gap-1 text-xs')}
        onClick={onDownloadSlide}
        title="Download current slide as PNG"
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Slide</span>
      </button>
      <button
        disabled={isDownloading}
        className={cn(btnClass, 'flex items-center gap-1 text-xs')}
        onClick={onDownloadAll}
        title="Download all slides as ZIP"
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">ZIP</span>
      </button>

      {/* Save */}
      <button
        onClick={onSave}
        disabled={isSaving}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-white text-xs font-medium hover:bg-primary/90 transition-colors disabled:opacity-60"
      >
        <Save className="w-3.5 h-3.5" />
        {isSaving ? 'Saving...' : 'Save'}
      </button>
    </div>
  )
}
