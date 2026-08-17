'use client'

import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Spinner } from '@/components/ui/spinner'
import { RefreshCw, Plus } from 'lucide-react'
import type { StorySceneWithMeta } from './StoryWizard'

interface Step3ScriptProps {
  scenes: StorySceneWithMeta[]
  expectedSceneNumbers: number[]
  generating: boolean
  error: string | null
  onGenerate: (sceneNumbers?: number[]) => void
  onEditScene: (sceneId: string, field: 'script_text' | 'description', value: string) => void
  onApprove: () => void
  approving: boolean
}

export function Step3Script({
  scenes, expectedSceneNumbers, generating, error, onGenerate, onEditScene, onApprove, approving,
}: Step3ScriptProps) {
  // Single source of truth: the expected scene count is exactly the number of beats.
  const expectedSceneCount = expectedSceneNumbers.length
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
  // A beat whose scene never saved (generation failed with no row) leaves a gap —
  // it carries no generationError to surface, so derive it from the beat numbers.
  const presentNumbers = new Set(scenes.map(s => s.scene_number))
  const missingSceneNumbers = expectedSceneNumbers.filter(n => !presentNumbers.has(n))
  // Render present scenes and missing-scene placeholders together, in scene order.
  const orderedNumbers = Array.from(
    new Set(expectedSceneNumbers.concat(scenes.map(s => s.scene_number)))
  ).sort((a, b) => a - b)

  const disabledReason = generating
    ? null
    : missingSceneNumbers.length > 0
      ? `Scene ${missingSceneNumbers.join(', ')} ${missingSceneNumbers.length > 1 ? 'have' : 'has'} not been generated yet — generate ${missingSceneNumbers.length > 1 ? 'them' : 'it'} above to continue.`
      : !allSaved
        ? 'Saving your edits…'
        : null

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
        {orderedNumbers.map(sceneNumber => {
          const scene = scenes.find(s => s.scene_number === sceneNumber)
          if (!scene) {
            return (
              <li key={`missing-${sceneNumber}`} className="rounded-lg border border-dashed border-destructive/50 p-4">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold text-foreground">Scene {sceneNumber}</p>
                  <span className="text-xs text-destructive">Not generated</span>
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  This scene failed to generate, so it has no content yet. Generate just this scene — the others are untouched.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  disabled={generating}
                  onClick={() => onGenerate([sceneNumber])}
                >
                  {generating ? <Spinner className="mr-2 h-3.5 w-3.5" /> : <Plus className="mr-2 h-3.5 w-3.5" />}
                  Generate Scene {sceneNumber}
                </Button>
              </li>
            )
          }
          return (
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
              {scene.generationError && (
                <p className="mt-2 text-xs text-destructive">{scene.generationError}</p>
              )}
              <label className="mt-2 block text-xs font-medium text-muted-foreground">Visual description</label>
              <Textarea
                value={scene.description ?? ''}
                minRows={2}
                maxRows={10}
                expandLabel="Edit visual description"
                maxLength={2000}
                className="mt-1 text-sm"
                onChange={e => onEditScene(scene.id, 'description', e.target.value)}
              />
              <label className="mt-3 block text-xs font-medium text-muted-foreground">Spoken script</label>
              <Textarea
                value={scene.script_text ?? ''}
                minRows={3}
                maxRows={16}
                expandLabel="Edit spoken script"
                maxLength={10000}
                className="mt-1 text-sm"
                onChange={e => onEditScene(scene.id, 'script_text', e.target.value)}
              />
            </li>
          )
        })}
      </ol>

      {failedScenes.length > 0 && (
        <p className="text-sm text-destructive">
          {failedScenes.length} scene(s) failed — use the per-scene retry button.
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-col items-end gap-2">
        {disabledReason && <p className="text-xs text-muted-foreground">{disabledReason}</p>}
        <Button
          onClick={onApprove}
          disabled={generating || approving || missingSceneNumbers.length > 0 || !allSaved}
        >
          {approving ? <Spinner className="mr-2 h-4 w-4" /> : null}
          Approve script — continue
        </Button>
      </div>
    </div>
  )
}
