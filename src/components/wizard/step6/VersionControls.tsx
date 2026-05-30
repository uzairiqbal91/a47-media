'use client'

import { Button } from '@/components/ui/button'
import type { ContentOutputRow } from './types'

interface VersionControlsProps {
  allVersions: ContentOutputRow[]
  currentVersion: number
  showVersionComparison: boolean
  onToggleComparison: () => void
  onVersionSwitch: (versionNumber: number) => void
  onMakeCurrent: (versionNumber: number) => void
}

/**
 * Version navigation (Prev/Next/Make Current) plus the optional version
 * comparison grid. Renders nothing when there is only a single version.
 */
export function VersionControls({
  allVersions,
  currentVersion,
  showVersionComparison,
  onToggleComparison,
  onVersionSwitch,
  onMakeCurrent,
}: VersionControlsProps) {
  if (allVersions.length <= 1) return null

  const currentIsCurrent = allVersions.find(v => v.version_number === currentVersion)?.is_current

  return (
    <>
      {/* Version Controls */}
      <div className="mb-6 p-4 bg-muted/50 rounded-xl border">
        <div className="flex items-center justify-between mb-3">
          <h4 className="text-sm font-bold text-foreground font-display">
            Version {currentVersion} of {allVersions.length}
          </h4>
          <button
            onClick={onToggleComparison}
            className="text-xs text-primary hover:text-primary/80 font-semibold"
          >
            {showVersionComparison ? 'Hide' : 'Compare'} Versions
          </button>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onVersionSwitch(currentVersion - 1)}
            disabled={currentVersion === 1}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
            Prev
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onVersionSwitch(currentVersion + 1)}
            disabled={currentVersion === allVersions.length}
          >
            Next
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </Button>
          {!currentIsCurrent && (
            <Button
              variant="default"
              size="sm"
              onClick={() => onMakeCurrent(currentVersion)}
              className="ml-auto"
            >
              Make Current
            </Button>
          )}
        </div>
      </div>

      {/* Version Comparison */}
      {showVersionComparison && (
        <div className="mb-6 p-4 bg-background rounded-xl border">
          <h4 className="text-sm font-bold text-foreground mb-3 font-display">Version Comparison</h4>
          <div className="grid grid-cols-1 gap-3">
            {allVersions.map((version) => (
              <div
                key={version.version_number}
                className={`p-3 rounded-lg border-2 transition-all cursor-pointer ${
                  version.version_number === currentVersion
                    ? 'bg-primary/5 border-primary'
                    : 'bg-muted/50 border hover:border-primary/50'
                }`}
                onClick={() => onVersionSwitch(version.version_number)}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="font-semibold text-foreground text-sm">
                    Version {version.version_number}
                  </span>
                  {version.is_current && (
                    <span className="px-2 py-0.5 bg-primary text-white rounded text-xs font-semibold">
                      Current
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground mb-2">
                  {new Date(version.created_at).toLocaleString()}
                </div>
                <div className="text-xs text-foreground line-clamp-2">
                  {version.infographic_image ? (
                    <img
                      src={version.infographic_image.image_url}
                      alt={`Infographic V${version.version_number}`}
                      className="w-full max-w-[80px] h-auto rounded border"
                    />
                  ) : (
                    <>
                      {version.carousel_copy?.story_summary ||
                       version.content?.body?.substring(0, 120) ||
                       (version.carousel_structure ? `Carousel with ${version.carousel_structure.total_slides} slides` : 'No preview available')}
                      {!version.carousel_copy?.story_summary && version.content?.body && '...'}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  )
}
