'use client'

import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  AI_IMAGE_MODELS,
  AUTO_IMAGE_INTENT_LABELS,
  GPT_IMAGE_2_QUALITIES,
  GPT_IMAGE_2_SIZES,
  IMAGE_SIZE_LABELS,
  type GptImage2Quality,
  type GptImage2Size,
  type ImageSize,
} from '@/lib/ai/ai-image-models'
import type { AutoImagePlan } from '@/lib/ai/ai-image-auto-plan'
import { formatUsageDollars } from '@/lib/usage/prices'

interface Props {
  plan: AutoImagePlan
  onChangeSettings: () => void
}

function formatLabel(plan: AutoImagePlan): string {
  if (plan.aspectRatio in GPT_IMAGE_2_SIZES) {
    return GPT_IMAGE_2_SIZES[plan.aspectRatio as GptImage2Size]
  }
  const sizeLabel = IMAGE_SIZE_LABELS[plan.size as ImageSize] ?? plan.size
  return plan.size === '2K' ? '2K resolution' : sizeLabel
}

function qualityLabel(plan: AutoImagePlan): string {
  if (plan.quality in GPT_IMAGE_2_QUALITIES) {
    return GPT_IMAGE_2_QUALITIES[plan.quality as GptImage2Quality].split(' — ')[0]
  }
  return 'Model default'
}

export function AutoImagePlanPreview({ plan, onChangeSettings }: Props) {
  const creditLabel = formatUsageDollars(plan.estimatedCredits)
  const hasSelectableQuality = plan.quality in GPT_IMAGE_2_QUALITIES
  const hasAspectRatio = plan.aspectRatio in GPT_IMAGE_2_SIZES

  return (
    <section
      aria-label="Automatic image configuration"
      className="mb-3 rounded-xl border border-primary/25 bg-primary/5 p-3"
    >
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
        <div aria-label="Model">
          <dt className="text-muted-foreground">Model</dt>
          <dd className="font-medium text-foreground">{AI_IMAGE_MODELS[plan.model].label}</dd>
        </div>
        {plan.intent && (
          <div aria-label="Detected goal">
            <dt className="text-muted-foreground">Detected goal</dt>
            <dd className="font-medium text-foreground">{AUTO_IMAGE_INTENT_LABELS[plan.intent]}</dd>
          </div>
        )}
        {hasAspectRatio ? (
          <div aria-label="Aspect ratio">
            <dt className="text-muted-foreground">Aspect ratio</dt>
            <dd className="font-medium text-foreground">{formatLabel(plan)}</dd>
          </div>
        ) : (
          <div aria-label="Resolution">
            <dt className="text-muted-foreground">Resolution</dt>
            <dd className="font-medium text-foreground">{formatLabel(plan)}</dd>
          </div>
        )}
        {hasSelectableQuality && (
          <div aria-label="Quality">
            <dt className="text-muted-foreground">Quality</dt>
            <dd className="font-medium text-foreground">{qualityLabel(plan)}</dd>
          </div>
        )}
        <div aria-label="Estimated usage">
          <dt className="text-muted-foreground">Estimated usage</dt>
          <dd className="font-medium text-foreground">{creditLabel}</dd>
        </div>
      </dl>

      <div aria-label="Reason" className="mt-2 text-xs leading-relaxed text-foreground/80">
        <span className="sr-only">Reason: </span>
        {plan.reason}
      </div>

      {plan.warnings.length > 0 && (
        <div aria-label="Warnings" className="mt-2 text-xs text-muted-foreground">
          <span className="sr-only">Warnings: </span>
          <ul className="space-y-1">
            {plan.warnings.map(warning => (
              <li key={warning} className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
                <span>{warning}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Button type="button" variant="ghost" size="sm" onClick={onChangeSettings} className="mt-2 h-8 px-2 text-xs">
        Change settings
      </Button>
    </section>
  )
}
