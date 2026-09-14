'use client'

import { AI_VIDEO_MODELS, type ModelId } from '@/lib/ai/ai-video-models'
import type { AutoVideoOperation, AutoVideoPlan, AutoVideoReferenceUse } from '@/lib/ai/ai-video-auto-contracts'
import { Button } from '@/components/ui/button'

const operationLabels: Record<AutoVideoOperation, string> = {
  create: 'Create a video', animate_image: 'Animate an image', reference_guided: 'Generate using references',
  attach_audio: 'Attach audio', edit_video: 'Edit a video', motion_transfer: 'Transfer motion',
}
const referenceLabels: Record<AutoVideoReferenceUse, string> = {
  source_image: 'Source image', visual_reference: 'Visual reference', character_reference: 'Character reference',
  reference_video: 'Video reference', audio_reference: 'Audio reference', audio_track: 'Audio track',
  edit_video: 'Video to edit', appearance_image: 'Appearance image', motion_video: 'Motion video',
}
const audioLabels: Record<AutoVideoPlan['settings']['audio'], string> = {
  generated: 'Generated audio', off: 'Off', native: 'Model default', original: 'Original audio',
  reference: 'Audio reference', track: 'Supplied audio track',
}

export function autoVideoCreditCommitment(plan: AutoVideoPlan): string {
  const credits = `${plan.estimatedCredits} ${plan.estimatedCredits === 1 ? 'credit' : 'credits'}`
  if (plan.estimateKind === 'maximum_hold') return `Up to ${credits} held upfront. Final usage is reconciled.`
  if (plan.estimateKind === 'provider_reconciled') return `${credits} held upfront. Final credits are reconciled against provider usage.`
  return credits
}

export function AutoVideoPlanPreview({ plan, onChangeSettings, disabled = false }: {
  plan: AutoVideoPlan
  onChangeSettings?: () => void
  disabled?: boolean
}) {
  const modelLabel = Object.hasOwn(AI_VIDEO_MODELS, plan.model) ? AI_VIDEO_MODELS[plan.model as ModelId].label : plan.model
  const settings = {
    Model: modelLabel,
    Operation: operationLabels[plan.operation],
    Duration: plan.settings.duration === 'provider_determined' ? 'Provider determined' : `${plan.settings.duration} seconds`,
    'Aspect ratio': plan.settings.ratio === 'source_derived' ? 'From source' : plan.settings.ratio === 'adaptive' ? 'Adaptive' : plan.settings.ratio,
    Resolution: plan.settings.resolution === 'provider_determined' ? 'Provider determined' : plan.settings.resolution.toLowerCase(),
    Audio: audioLabels[plan.settings.audio],
    Quantity: '1 video',
    'Credit commitment': autoVideoCreditCommitment(plan),
  }

  return (
    <section aria-label="Automatic video configuration" aria-live="polite" className="space-y-3 rounded-xl border border-primary/25 bg-primary/5 p-3">
      <p aria-label="Selection" className="text-xs font-medium">
        {plan.source === 'deterministic' ? 'Conservative automatic fallback' : 'Automatic recommendation'}
      </p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
        {Object.entries(settings).map(([label, value]) => (
          <div key={label} aria-label={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <div aria-label="Reference uses" className="text-xs">
        <p className="text-muted-foreground">Reference uses</p>
        {plan.referenceUses.length ? (
          <ul className="mt-1 space-y-1">
            {plan.referenceUses.map(({ referenceIndex, use }) => (
              <li key={referenceIndex}>Reference {referenceIndex + 1}: {referenceLabels[use]}</li>
            ))}
          </ul>
        ) : <p>No references</p>}
      </div>
      <p aria-label="Reason" className="text-xs leading-relaxed text-foreground/80">{plan.reason}</p>
      {plan.warnings.length > 0 && (
        <div aria-label="Warnings" className="text-xs text-muted-foreground">
          <p className="font-medium">Warnings</p>
          <ul className="mt-1 space-y-1">{plan.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
        </div>
      )}
      {onChangeSettings && (
        <Button type="button" variant="ghost" size="sm" onClick={onChangeSettings} disabled={disabled} className="h-8 px-2 text-xs">
          Change settings
        </Button>
      )}
    </section>
  )
}
