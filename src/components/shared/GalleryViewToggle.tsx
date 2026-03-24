'use client'

import { cn } from '@/lib/utils'

export type GalleryViewMode = 'compact' | 'detailed'

const STORAGE_KEY = 'a47:gallery-view-mode'

export function getInitialViewMode(): GalleryViewMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored === 'compact' || stored === 'detailed') return stored
  } catch {
    // SSR or private browsing
  }
  return 'detailed'
}

export function persistViewMode(mode: GalleryViewMode) {
  try {
    localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    // Private browsing
  }
}

interface GalleryViewToggleProps {
  mode: GalleryViewMode
  onChange: (mode: GalleryViewMode) => void
}

export function GalleryViewToggle({ mode, onChange }: GalleryViewToggleProps) {
  return (
    <div className="flex items-center rounded-md border border-border bg-background">
      {/* Compact (grid only) */}
      <button
        type="button"
        onClick={() => onChange('compact')}
        className={cn(
          'p-1.5 rounded-l-md transition-colors',
          mode === 'compact'
            ? 'bg-primary/10 text-primary'
            : 'text-muted-foreground hover:text-foreground'
        )}
        aria-label="Compact view"
        title="Compact view"
      >
        <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 16 16" stroke="currentColor" strokeWidth={1.5}>
          <rect x="1" y="1" width="6" height="6" rx="1" />
          <rect x="9" y="1" width="6" height="6" rx="1" />
          <rect x="1" y="9" width="6" height="6" rx="1" />
          <rect x="9" y="9" width="6" height="6" rx="1" />
        </svg>
      </button>
      {/* Detailed (grid + text) */}
      <button
        type="button"
        onClick={() => onChange('detailed')}
        className={cn(
          'p-1.5 rounded-r-md transition-colors',
          mode === 'detailed'
            ? 'bg-primary/10 text-primary'
            : 'text-muted-foreground hover:text-foreground'
        )}
        aria-label="Detailed view"
        title="Detailed view"
      >
        <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 16 16" stroke="currentColor" strokeWidth={1.5}>
          <rect x="1" y="1" width="6" height="4" rx="1" />
          <line x1="1" y1="7" x2="7" y2="7" />
          <rect x="9" y="1" width="6" height="4" rx="1" />
          <line x1="9" y1="7" x2="15" y2="7" />
          <rect x="1" y="9" width="6" height="4" rx="1" />
          <line x1="1" y1="15" x2="7" y2="15" />
          <rect x="9" y="9" width="6" height="4" rx="1" />
          <line x1="9" y1="15" x2="15" y2="15" />
        </svg>
      </button>
    </div>
  )
}
