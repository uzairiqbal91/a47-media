'use client'

/**
 * Home (New Direction) · the recipe behind a use-case card. ENG-1064.
 * Replaces InspirationVariationSheet on the New Direction Home. The Live Home keeps the sheet.
 * Read-only recipe: the prompt (copy, See more), settings as chips, then Use this recipe, which fills
 * the studio exactly as the sheet's Create did. People edit in the studio, not here.
 * Image cards also offer Animate in Video (the sheet's Output → Video).
 */

import { Clapperboard, Sparkles } from 'lucide-react'
import { RecipeDialog } from '@/components/creation/recipe-dialog'
import type { RecipeSetting } from '@/components/creation/recipe-panel'
import type { InspirationVariation } from '@/components/dashboard/InspirationVariationSheet'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import type { InspirationItem } from '@/lib/dashboard/inspiration-catalog'

const KIND_TAG: Record<InspirationItem['type'], string> = { image: 'Image', video: 'Video', audio: 'Sound scene' }

function ratioOf(width: number, height: number): string {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
  const d = gcd(width, height)
  const [w, h] = [width / d, height / d]
  // Catalog sizes are 1086 × 1448, 1448 × 1086, 1254², 1672 × 941: name the nearest common ratio.
  const r = width / height
  const common: [number, string][] = [[1, '1:1'], [3 / 4, '3:4'], [4 / 3, '4:3'], [9 / 16, '9:16'], [16 / 9, '16:9']]
  const near = common.find(([value]) => Math.abs(value - r) < 0.03)
  return near ? near[1] : `${w}:${h}`
}

export function recipeSettingsFor(item: InspirationItem): RecipeSetting[] {
  if (item.type === 'audio') {
    return [
      { label: 'Length', value: `${item.durationSeconds} s` },
      ...item.references.map((reference) => ({ label: 'Reference', value: reference.label })),
    ]
  }
  const prefill = item.videoPrefill
  if (prefill) {
    const model = AI_VIDEO_MODELS[prefill.model as keyof typeof AI_VIDEO_MODELS]?.label ?? prefill.model
    return [
      { label: 'Model', value: model },
      { label: 'Length', value: `${prefill.duration} s` },
      ...(prefill.ratio ? [{ label: 'Ratio', value: prefill.ratio }] : []),
      ...(prefill.generateAudio === null ? [] : [{ label: 'Sound', value: prefill.generateAudio ? 'On' : 'Off' }]),
    ]
  }
  return [{ label: 'Ratio', value: ratioOf(item.width, item.height) }]
}

/** The same payloads InspirationVariationSheet's Create sent, without the editing step. */
export function variationFor(item: InspirationItem, mode: 'image' | 'video' = item.videoPrefill ? 'video' : item.type === 'audio' ? 'video' : item.type): InspirationVariation {
  if (item.type === 'audio') {
    return {
      mode: 'sound-scene',
      prompt: item.prompt,
      durationSeconds: item.durationSeconds,
      promptParts: [...item.promptParts],
      references: item.references.map(({ label: _label, ...reference }) => reference),
      referenceLabels: Object.fromEntries(item.references.map((reference) => [reference.referenceKey, reference.label])),
    }
  }
  if (item.videoPrefill && mode === 'video') {
    const shape = item.videoPrefill.ratio ?? '16:9'
    return {
      mode: 'video',
      prompt: item.prompt,
      shape,
      count: 1,
      model: item.videoPrefill.model,
      options: {
        duration: item.videoPrefill.duration,
        ratio: shape,
        ...(item.videoPrefill.generateAudio !== null ? { generateAudio: item.videoPrefill.generateAudio } : {}),
      },
    }
  }
  return {
    mode,
    prompt: item.prompt,
    shape: mode === 'image' ? '1:1' : '16:9',
    count: 1,
    referenceUrl: item.type === 'video' ? item.posterSrc : item.previewSrc,
  }
}

function RecipeMedia({ item }: { item: InspirationItem }) {
  if (item.type === 'video') {
    return (
      <video
        key={item.id}
        src={item.previewSrc}
        poster={item.posterSrc}
        controls
        playsInline
        loop
        preload="metadata"
        aria-label={item.alt}
        className="max-h-full max-w-full rounded-card bg-black object-contain"
        style={{ aspectRatio: `${item.width} / ${item.height}` }}
      />
    )
  }
  if (item.type === 'audio') {
    return (
      <figure className="flex w-full max-w-[560px] flex-col gap-4">
        <img src={item.posterSrc} alt={item.alt} className="max-h-[60dvh] w-full rounded-card object-cover" />
        <audio aria-label={`Play ${item.title}`} src={item.audioSrc} controls preload="none" className="h-11 w-full" />
      </figure>
    )
  }
  return <img src={item.previewSrc} alt={item.alt} className="max-h-full max-w-full rounded-card object-contain" style={{ aspectRatio: `${item.width} / ${item.height}` }} />
}

export function HomeRecipeDialog({
  item, open, onOpenChange, onCreate,
}: {
  item: InspirationItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreate: (variation: InspirationVariation) => void
}) {
  if (!item) return null
  const backdrop = item.type === 'image' ? item.previewSrc : item.posterSrc
  return (
    <RecipeDialog
      open={open}
      onOpenChange={onOpenChange}
      media={<RecipeMedia item={item} />}
      mediaLabel={`${KIND_TAG[item.type]} example`}
      backdropSrc={backdrop}
      tags={[KIND_TAG[item.type]]}
      title={item.title}
      prompt={item.prompt}
      settings={recipeSettingsFor(item)}
      primary={{ label: 'Use this recipe', icon: Sparkles, onSelect: () => onCreate(variationFor(item)) }}
      secondary={item.type === 'image' ? [{ label: 'Animate in Video', icon: Clapperboard, onSelect: () => onCreate(variationFor(item, 'video')) }] : []}
      footnote={item.type === 'audio' ? 'Opens Sound scene with this prompt.' : `Opens ${item.videoPrefill || item.type === 'video' ? 'Video' : 'Image'} Studio with this prompt.`}
    />
  )
}
