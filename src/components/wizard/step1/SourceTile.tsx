'use client'

import type { ReactNode } from 'react'

interface SourceTileProps {
  icon: ReactNode
  title: string
  description: string
  isActive: boolean
  isProcessing: boolean
  onClick: () => void
  /** Social Post tile spans the full width; Browse/Research sit in a 2-col grid. */
  fullWidth?: boolean
}

/** One source-selector tile (Browse Feed / Research & Create / Social Post). */
export function SourceTile({ icon, title, description, isActive, isProcessing, onClick, fullWidth = false }: SourceTileProps) {
  return (
    <button
      onClick={onClick}
      disabled={isProcessing}
      className={`${fullWidth ? 'w-full mb-6 ' : ''}rounded-xl border-2 p-5 text-left transition-all ${
        isProcessing
          ? 'opacity-50 cursor-not-allowed border-border bg-muted/30'
          : isActive
          ? 'border-primary bg-primary/5'
          : 'border-dashed border-border hover:border-primary hover:bg-primary/5 cursor-pointer'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className={`w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${
          isActive ? 'bg-primary/20' : 'bg-primary/10'
        }`}>
          {icon}
        </div>
        <div>
          <h4 className="text-sm font-bold text-foreground font-display mb-0.5">
            {title}
          </h4>
          <p className="text-xs text-muted-foreground font-sans">
            {description}
          </p>
        </div>
      </div>
    </button>
  )
}
