'use client'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { getRefinementPresets, type RefinementPreset } from '@/lib/wizard/format-config'

interface RefinementPresetsProps {
  isInfographicFormat: boolean
  isCarouselFormat: boolean
  /** wizardData.format?.format — drives non-graphic refinement presets */
  formatType?: string
  isRefining: boolean
  refiningPreset: string | null
  onRefine: (preset: RefinementPreset) => void
}

const REFRESH_ICON_PATH = 'M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15'

const INFOGRAPHIC_PRESETS: RefinementPreset[] = [
  { label: 'Bolder Colors', instruction: 'Use more vibrant, bold colors with higher contrast' },
  { label: 'Simpler Layout', instruction: 'Simplify the layout with fewer visual elements and more whitespace' },
  { label: 'More Detail', instruction: 'Add more data points, icons, and visual detail to the infographic' },
]

function PresetButton({
  preset,
  isRefining,
  isThisRefining,
  onRefine,
}: {
  preset: RefinementPreset
  isRefining: boolean
  isThisRefining: boolean
  onRefine: (preset: RefinementPreset) => void
}) {
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() => onRefine(preset)}
      disabled={isRefining}
      className="justify-start text-xs"
    >
      {isThisRefining ? (
        <Spinner className="w-3.5 h-3.5" />
      ) : (
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={REFRESH_ICON_PATH} />
        </svg>
      )}
      {preset.label}
    </Button>
  )
}

/**
 * Refinement controls. Three variants:
 * - Infographic: fixed visual presets that regenerate the image as a new version
 * - Carousel: a note pointing the user at Regenerate (no inline refinement)
 * - Other formats: format-specific quick-refinement presets (or nothing)
 */
export function RefinementPresets({
  isInfographicFormat,
  isCarouselFormat,
  formatType,
  isRefining,
  refiningPreset,
  onRefine,
}: RefinementPresetsProps) {
  if (isInfographicFormat) {
    return (
      <div className="mb-6">
        <h4 className="text-sm font-bold text-foreground mb-3 font-display">
          Refine Infographic
          {isRefining && <span className="ml-2 text-primary">(Regenerating...)</span>}
        </h4>
        <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
          {INFOGRAPHIC_PRESETS.map((preset) => (
            <PresetButton
              key={preset.label}
              preset={preset}
              isRefining={isRefining}
              isThisRefining={refiningPreset === preset.label}
              onRefine={onRefine}
            />
          ))}
        </div>
        <p className="text-xs text-muted-foreground mt-2 font-sans">
          Each refinement regenerates the infographic as a new version.
        </p>
      </div>
    )
  }

  if (isCarouselFormat) {
    return (
      <div className="mb-6">
        <p className="text-sm text-muted-foreground font-sans">
          To regenerate carousel content with different templates or copy, use the Regenerate button below.
        </p>
      </div>
    )
  }

  const presets = getRefinementPresets(formatType)
  if (presets.length === 0) return null

  return (
    <div className="mb-6">
      <h4 className="text-sm font-bold text-foreground mb-3 font-display">
        Quick Refinements
        {isRefining && <span className="ml-2 text-primary">(Refining...)</span>}
      </h4>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
        {presets.map((preset) => (
          <PresetButton
            key={preset.label}
            preset={preset}
            isRefining={isRefining}
            isThisRefining={refiningPreset === preset.label}
            onRefine={onRefine}
          />
        ))}
      </div>
      <p className="text-xs text-muted-foreground mt-2 font-sans">
        Each refinement creates a new version you can compare.
      </p>
    </div>
  )
}
