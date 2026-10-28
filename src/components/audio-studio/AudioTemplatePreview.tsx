'use client'

/**
 * A47 New Direction · Audio template preview. The Audio studio's Inspirations open the same shared
 * TemplatePreviewDialog as Video and Image templates: full screen, the cover on a blurred backdrop,
 * the dark recipe panel on the right (prompt box with copy, settings chips, Use template).
 * Replaced InspirationVariationSheet (the old look's white "Inspiration" card, removed in ENG-1716).
 *
 * Media follows the audio preview in NewDirectionMediaPreview: the cover, then the shared AudioPlayer.
 * Use template never generates: the caller fills the editor and the duration.
 */

import type { InspirationVariation } from '@/components/dashboard/inspiration-variation'
import { TemplatePreviewDialog } from '@/components/creation/template-preview-dialog'
import { AudioPlayer, formatAudioTime } from '@/components/creation/audio-player'
import type { PreviewSetting } from '@/components/creation/preview-dialog'
import type { AudioInspirationItem } from '@/lib/dashboard/inspiration-catalog'

/** What "Use template" hands to the Sound Scene editor (the same shape the old sheet sent). */
export function soundSceneVariation(item: AudioInspirationItem): Extract<InspirationVariation, { mode: 'sound-scene' }> {
  return {
    mode: 'sound-scene',
    prompt: item.prompt,
    durationSeconds: item.durationSeconds,
    promptParts: [...item.promptParts],
    references: item.references.map(({ label: _label, ...reference }) => reference),
    referenceLabels: Object.fromEntries(item.references.map((reference) => [reference.referenceKey, reference.label])),
  }
}

export function AudioTemplatePreview({ template, onClose, onUse }: {
  template: AudioInspirationItem | null
  onClose: () => void
  onUse: (template: AudioInspirationItem) => void
}) {
  if (!template) return null
  const settings: PreviewSetting[] = [
    { label: 'Model', value: 'Seed Audio 1.0' },
    { label: 'Length', value: `${template.durationSeconds} s` },
    ...template.references.map((reference) => ({ label: 'Reference', value: reference.label })),
  ]
  return (
    <TemplatePreviewDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      templateId={template.id}
      eyebrow="Audio template"
      title={template.title}
      meta={`Sound scene · ${formatAudioTime(template.durationSeconds)}`}
      prompt={template.prompt}
      settings={settings}
      backdropSrc={template.posterSrc}
      mediaLabel="Audio viewer"
      media={(
        <div className="flex size-full items-center justify-center">
          <div className="flex aspect-[4/5] max-h-full w-full max-w-[520px] flex-col gap-4">
            <div className="relative min-h-0 flex-1 overflow-hidden rounded-card bg-stage">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={template.posterSrc} alt="" className="absolute inset-0 size-full object-cover" />
            </div>
            <AudioPlayer src={template.audioSrc} label={template.title} durationHint={template.durationSeconds} />
          </div>
        </div>
      )}
      onUse={() => onUse(template)}
    />
  )
}
