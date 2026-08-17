'use client'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { RefreshCw, Sparkles } from 'lucide-react'
import { STORY_VISUAL_STYLES, VISUAL_STYLE_LABELS, type StoryReferenceAsset, type VisualStyle } from '@/types/story-studio'
import { aspectBoxClass } from '@/lib/story-studio/aspect'

const KIND_LABELS: Record<StoryReferenceAsset['kind'], string> = {
  character: 'Character',
  environment: 'Location',
  style: 'Style',
}

interface Step4ReferencesProps {
  references: StoryReferenceAsset[]
  aspectRatio: string | null
  proposing: boolean
  error: string | null
  generatingIds: Set<string>
  onPropose: () => void
  onEditDescription: (id: string, description: string) => void
  onGenerate: (id: string) => void
  onApprove: () => void
  approving: boolean
  visualStyle: VisualStyle
  onChangeVisualStyle: (style: VisualStyle) => void
  styleChanged: boolean
  onRegenerateAll: () => void
  onGenerateAll: () => void
}

function VisualStyleBar({ value, onChange }: { value: VisualStyle; onChange: (s: VisualStyle) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-foreground">Visual style</p>
        <p className="text-xs text-muted-foreground">Locks the art direction across every character, location, and shot. Change it before generating images.</p>
      </div>
      <div className="ml-auto w-48">
        <Select value={value} onValueChange={v => onChange(v as VisualStyle)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {STORY_VISUAL_STYLES.map(s => <SelectItem key={s} value={s}>{VISUAL_STYLE_LABELS[s]}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

export function Step4References({
  references, aspectRatio, proposing, error, generatingIds, onPropose, onEditDescription, onGenerate, onApprove, approving,
  visualStyle, onChangeVisualStyle, styleChanged, onRegenerateAll, onGenerateAll,
}: Step4ReferencesProps) {
  const anyGenerating = references.some(r => generatingIds.has(r.id) || r.status === 'generating')
  // references that still need a first image (not ready, not in-flight)
  const pendingCount = references.filter(r => r.status !== 'ready' && r.status !== 'generating' && !generatingIds.has(r.id)).length
  if (references.length === 0) {
    return (
      <div className="space-y-4 px-5 py-5">
        <VisualStyleBar value={visualStyle} onChange={onChangeVisualStyle} />
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <p className="max-w-md text-sm text-muted-foreground">
            The AI proposes your cast and locations from the script. You edit the descriptions, then generate each as a reference image — the anchor that keeps characters looking identical in every shot. 1 credit per image.
          </p>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button onClick={onPropose} disabled={proposing}>
            {proposing ? <Spinner className="mr-2 h-4 w-4" /> : <Sparkles className="mr-2 h-4 w-4" />}
            {proposing ? 'Casting…' : 'Propose characters & world'}
          </Button>
        </div>
      </div>
    )
  }

  const allReady = references.every(r => r.status === 'ready')

  return (
    <div className="space-y-4 px-5 py-5">
      <VisualStyleBar value={visualStyle} onChange={onChangeVisualStyle} />
      {styleChanged && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-4 py-3">
          <p className="min-w-0 flex-1 text-xs text-amber-800">
            Style changed. These characters &amp; locations are still in the old style, and shot keyframes are now marked outdated. Regenerate the references to apply the new style (1 credit each), then regenerate keyframes in the Storyboard step.
          </p>
          <Button size="sm" variant="outline" disabled={anyGenerating} onClick={onRegenerateAll}>
            {anyGenerating ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
            Regenerate all in new style
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {references.filter(r => r.status === 'ready').length} of {references.length} generated · 1 credit per image
        </p>
        {pendingCount > 0 && (
          <Button size="sm" disabled={anyGenerating} onClick={onGenerateAll}>
            {anyGenerating ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <Sparkles className="mr-2 h-3.5 w-3.5" />}
            Generate all ({pendingCount}) — {pendingCount} credit{pendingCount === 1 ? '' : 's'}
          </Button>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {references.map(ref => {
          const generating = generatingIds.has(ref.id) || ref.status === 'generating'
          return (
            <div key={ref.id} className="rounded-lg border border-border p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-sm font-semibold text-foreground">{ref.name}</p>
                <Badge variant="outline">{KIND_LABELS[ref.kind]}</Badge>
              </div>
              <div className={`relative mt-3 ${aspectBoxClass(aspectRatio)} mx-auto max-h-80 w-full overflow-hidden rounded-md border border-border bg-muted`}>
                {ref.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={ref.image_url} alt={ref.name} className="h-full w-full object-contain" />
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                    {generating ? <Spinner className="h-5 w-5" /> : 'Not generated yet'}
                  </div>
                )}
              </div>
              <Textarea
                value={ref.description}
                minRows={3}
                maxRows={12}
                expandLabel="Edit reference description"
                maxLength={2000}
                className="mt-3 text-xs"
                disabled={generating}
                onChange={e => onEditDescription(ref.id, e.target.value)}
              />
              <Button
                variant={ref.status === 'ready' ? 'outline' : 'default'}
                size="sm"
                className="mt-2 w-full"
                disabled={generating}
                onClick={() => onGenerate(ref.id)}
              >
                {generating ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
                {ref.status === 'ready' ? 'Regenerate — 1 credit' : 'Generate — 1 credit'}
              </Button>
              {ref.status === 'failed' && (
                <p className="mt-1 text-xs text-destructive">Generation failed — credit refunded. Adjust the description and retry.</p>
              )}
            </div>
          )
        })}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end">
        <Button onClick={onApprove} disabled={!allReady || approving || generatingIds.size > 0}>
          {approving ? <Spinner className="mr-2 h-4 w-4" /> : null}
          Approve references — build the storyboard
        </Button>
      </div>
    </div>
  )
}
