'use client'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Spinner } from '@/components/ui/spinner'
import { RefreshCw } from 'lucide-react'
import type { StorySceneWithMeta } from './StoryWizard'

interface Step3ScriptProps {
  scenes: StorySceneWithMeta[]
  expectedSceneCount: number
  generating: boolean
  error: string | null
  onGenerate: (sceneNumbers?: number[]) => void
  onEditScene: (sceneId: string, field: 'script_text' | 'description', value: string) => void
  onApprove: () => void
  approving: boolean
}

export function Step3Script({
  scenes, expectedSceneCount, generating, error, onGenerate, onEditScene, onApprove, approving,
}: Step3ScriptProps) {
  if (scenes.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
        <p className="max-w-md text-sm text-muted-foreground">
          Each beat becomes a scene with a visual description and spoken script. Generated per scene — a failed scene retries on its own without redoing the others.
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={() => onGenerate()} disabled={generating}>
          {generating ? <Spinner className="mr-2 h-4 w-4" /> : null}
          {generating ? 'Writing scenes…' : `Write ${expectedSceneCount} scenes`}
        </Button>
      </div>
    )
  }

  const failedScenes = scenes.filter(s => s.generationError)
  const allSaved = scenes.every(s => !s.saving)

  return (
    <div className="space-y-4 px-5 py-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          {scenes.length} of {expectedSceneCount} scenes · edits save automatically
        </p>
        <Button variant="outline" size="sm" onClick={() => onGenerate()} disabled={generating}>
          {generating ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <RefreshCw className="mr-2 h-3.5 w-3.5" />}
          Regenerate all
        </Button>
      </div>

      <ol className="space-y-4">
        {scenes.map(scene => (
          <li key={scene.id} className="rounded-lg border border-border p-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold text-foreground">Scene {scene.scene_number}</p>
              <div className="flex items-center gap-2">
                {scene.saving && <Spinner className="h-3.5 w-3.5" />}
                {scene.conflict && (
                  <span className="text-xs text-destructive">Modified in another tab — reload to sync</span>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={generating}
                  onClick={() => onGenerate([scene.scene_number])}
                  title="Regenerate this scene only"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
            <label className="mt-2 block text-xs font-medium text-muted-foreground">Visual description</label>
            <Textarea
              value={scene.description ?? ''}
              rows={2}
              maxLength={2000}
              className="mt-1 text-sm"
              onChange={e => onEditScene(scene.id, 'description', e.target.value)}
            />
            <label className="mt-3 block text-xs font-medium text-muted-foreground">Spoken script</label>
            <Textarea
              value={scene.script_text ?? ''}
              rows={3}
              maxLength={10000}
              className="mt-1 text-sm"
              onChange={e => onEditScene(scene.id, 'script_text', e.target.value)}
            />
          </li>
        ))}
      </ol>

      {failedScenes.length > 0 && (
        <p className="text-sm text-destructive">
          {failedScenes.length} scene(s) failed — use the per-scene retry button.
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end">
        <Button
          onClick={onApprove}
          disabled={generating || approving || scenes.length < expectedSceneCount || !allSaved}
        >
          {approving ? <Spinner className="mr-2 h-4 w-4" /> : null}
          Approve script — continue
        </Button>
      </div>
    </div>
  )
}
