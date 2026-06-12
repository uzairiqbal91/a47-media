'use client'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { RefreshCw, Sparkles } from 'lucide-react'
import type { StoryReferenceAsset } from '@/types/story-studio'

const KIND_LABELS: Record<StoryReferenceAsset['kind'], string> = {
  character: 'Character',
  environment: 'Location',
  style: 'Style',
}

interface Step4ReferencesProps {
  references: StoryReferenceAsset[]
  proposing: boolean
  error: string | null
  generatingIds: Set<string>
  onPropose: () => void
  onEditDescription: (id: string, description: string) => void
  onGenerate: (id: string) => void
  onApprove: () => void
  approving: boolean
}

export function Step4References({
  references, proposing, error, generatingIds, onPropose, onEditDescription, onGenerate, onApprove, approving,
}: Step4ReferencesProps) {
  if (references.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
        <p className="max-w-md text-sm text-muted-foreground">
          The AI proposes your cast and locations from the script. You edit the descriptions, then generate each as a reference image — the anchor that keeps characters looking identical in every shot. 1 credit per image.
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={onPropose} disabled={proposing}>
          {proposing ? <Spinner className="mr-2 h-4 w-4" /> : <Sparkles className="mr-2 h-4 w-4" />}
          {proposing ? 'Casting…' : 'Propose characters & world'}
        </Button>
      </div>
    )
  }

  const allReady = references.every(r => r.status === 'ready')

  return (
    <div className="space-y-4 px-5 py-5">
      <div className="grid gap-4 sm:grid-cols-2">
        {references.map(ref => {
          const generating = generatingIds.has(ref.id) || ref.status === 'generating'
          return (
            <div key={ref.id} className="rounded-lg border border-border p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-sm font-semibold text-foreground">{ref.name}</p>
                <Badge variant="outline">{KIND_LABELS[ref.kind]}</Badge>
              </div>
              <div className="relative mt-3 aspect-[9/16] max-h-72 w-full overflow-hidden rounded-md border border-border bg-muted">
                {ref.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={ref.image_url} alt={ref.name} className="h-full w-full object-cover" />
                ) : (
                  <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                    {generating ? <Spinner className="h-5 w-5" /> : 'Not generated yet'}
                  </div>
                )}
              </div>
              <Textarea
                value={ref.description}
                rows={3}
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
