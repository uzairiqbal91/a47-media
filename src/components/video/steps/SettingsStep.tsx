'use client'

import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import type { VideoWizardData, AvatarExpression, TalkingStyle } from '@/types/video'
import { ASPECT_RATIOS } from '@/types/video'

interface SettingsStepProps {
  wizardData: VideoWizardData
  updateWizardData: (updates: Partial<VideoWizardData>) => void
}

const EXPRESSIONS: { value: AvatarExpression; label: string; description: string }[] = [
  { value: 'default', label: 'Default', description: 'Neutral expression' },
  { value: 'happy', label: 'Happy', description: 'Cheerful expression' },
]

const TALKING_STYLES: { value: TalkingStyle; label: string; description: string }[] = [
  { value: 'stable', label: 'Stable', description: 'Consistent, calm tone' },
  { value: 'expressive', label: 'Expressive', description: 'Dynamic, animated tone' },
]

function getPitchDescription(pitch: number): string {
  if (pitch <= 2) return 'Very low'
  if (pitch <= 4) return 'Low'
  if (pitch <= 6) return 'Normal'
  if (pitch <= 8) return 'High'
  return 'Very high'
}

export function SettingsStep({ wizardData, updateWizardData }: SettingsStepProps) {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground mb-1">
          Video Settings
        </h3>
        <p className="text-sm text-muted-foreground">
          Configure aspect ratio, expression, and voice settings
        </p>
      </div>

      {/* Aspect Ratio */}
      <div className="space-y-3">
        <Label className="text-sm font-semibold">Aspect Ratio</Label>
        <div className="grid grid-cols-5 gap-2">
          {ASPECT_RATIOS.map((ratio) => {
            const selected = wizardData.aspectRatio.label === ratio.label
            return (
              <button
                key={ratio.label}
                onClick={() => updateWizardData({ aspectRatio: ratio })}
                className={cn(
                  'flex flex-col items-center gap-1.5 p-3 rounded-lg border-2 transition-all',
                  selected
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                )}
              >
                <div
                  className={cn(
                    'border-2 rounded-sm',
                    selected ? 'border-primary' : 'border-muted-foreground/30'
                  )}
                  style={{
                    width: `${Math.min(40, (ratio.width / ratio.height) * 24)}px`,
                    height: `${Math.min(40, (ratio.height / ratio.width) * 24)}px`,
                  }}
                />
                <span className="text-xs font-medium">{ratio.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Expression */}
      <div className="space-y-3">
        <Label className="text-sm font-semibold">Expression</Label>
        <div className="grid grid-cols-2 gap-3">
          {EXPRESSIONS.map((exp) => {
            const selected = wizardData.expression === exp.value
            return (
              <button
                key={exp.value}
                onClick={() => updateWizardData({ expression: exp.value })}
                className={cn(
                  'p-3 rounded-lg border-2 text-left transition-all',
                  selected
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                )}
              >
                <p className="text-sm font-medium">{exp.label}</p>
                <p className="text-xs text-muted-foreground">{exp.description}</p>
              </button>
            )
          })}
        </div>
      </div>

      {/* Talking Style */}
      <div className="space-y-3">
        <Label className="text-sm font-semibold">Talking Style</Label>
        <div className="grid grid-cols-2 gap-3">
          {TALKING_STYLES.map((style) => {
            const selected = wizardData.talkingStyle === style.value
            return (
              <button
                key={style.value}
                onClick={() => updateWizardData({ talkingStyle: style.value })}
                className={cn(
                  'p-3 rounded-lg border-2 text-left transition-all',
                  selected
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/50'
                )}
              >
                <p className="text-sm font-medium">{style.label}</p>
                <p className="text-xs text-muted-foreground">{style.description}</p>
              </button>
            )
          })}
        </div>
      </div>

      {/* Pitch */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <Label className="text-sm font-semibold">Voice Pitch</Label>
          <span className="text-xs text-muted-foreground">
            {wizardData.pitch} — {getPitchDescription(wizardData.pitch)}
          </span>
        </div>
        <input
          type="range"
          min={1}
          max={10}
          value={wizardData.pitch}
          onChange={(e) => updateWizardData({ pitch: Number(e.target.value) })}
          className="w-full accent-primary"
        />
        <div className="flex justify-between gap-2">
          {[3, 5, 8].map((v) => (
            <button
              key={v}
              onClick={() => updateWizardData({ pitch: v })}
              className={cn(
                'px-3 py-1 rounded-full text-xs font-medium border transition-colors',
                wizardData.pitch === v
                  ? 'bg-primary/10 text-primary border-primary/30'
                  : 'bg-muted border-border hover:bg-muted/80'
              )}
            >
              {v === 3 ? 'Low' : v === 5 ? 'Normal' : 'High'}
            </button>
          ))}
        </div>
      </div>

      {/* Avatar Position */}
      <div className="space-y-3">
        <Label className="text-sm font-semibold">Avatar Position</Label>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Horizontal (X)</span>
              <span className="text-xs font-medium tabular-nums">{wizardData.offsetX.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.01}
              value={wizardData.offsetX}
              onChange={(e) => updateWizardData({ offsetX: Number(e.target.value) })}
              className="w-full accent-primary"
            />
            <div className="flex justify-between gap-1">
              {[
                { label: 'Left', value: -0.5 },
                { label: 'Center', value: 0 },
                { label: 'Right', value: 0.5 },
              ].map((p) => (
                <button
                  key={p.label}
                  onClick={() => updateWizardData({ offsetX: p.value })}
                  className="px-2 py-0.5 rounded text-[10px] font-medium bg-muted border border-border hover:bg-muted/80"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Vertical (Y)</span>
              <span className="text-xs font-medium tabular-nums">{wizardData.offsetY.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={-1}
              max={1}
              step={0.01}
              value={wizardData.offsetY}
              onChange={(e) => updateWizardData({ offsetY: Number(e.target.value) })}
              className="w-full accent-primary"
            />
            <div className="flex justify-between gap-1">
              {[
                { label: 'Upper', value: -0.5 },
                { label: 'Center', value: 0 },
                { label: 'Lower', value: 0.5 },
              ].map((p) => (
                <button
                  key={p.label}
                  onClick={() => updateWizardData({ offsetY: p.value })}
                  className="px-2 py-0.5 rounded text-[10px] font-medium bg-muted border border-border hover:bg-muted/80"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
