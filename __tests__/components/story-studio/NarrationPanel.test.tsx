/**
 * <NarrationPanel> — per-scene narration review (the richer "Scene narration" section).
 *
 * Pins that each scripted scene's spoken text is shown inline with its voiced /
 * not-voiced status, so the user sees what will be voiced before spending the TTS
 * call. Whitespace-only scripts are excluded. (This supersedes the older single
 * "Review narration script" collapse — the per-scene section shows the same text
 * plus per-scene Voice / Rewrite controls.)
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { NarrationPanel } from '@/components/story-studio/NarrationPanel'
import type { StorySceneWithMeta } from '@/types/story-studio'

const base = {
  episode_id: 'e1', description: null, stale: false,
  narration_audio_url: null, updated_at: '2026-01-01',
}
const scenes: StorySceneWithMeta[] = [
  { ...base, id: 's1', scene_number: 1, script_text: 'Our hero arrives at dawn.', narration_status: 'none' },
  { ...base, id: 's2', scene_number: 2, script_text: 'The storm finally breaks.', narration_status: 'ready' },
  { ...base, id: 's3', scene_number: 3, script_text: '   ', narration_status: 'none' }, // no real script → excluded
]

function renderPanel() {
  return render(
    <NarrationPanel
      episodeId="e1"
      projectId="p1"
      scenes={scenes}
      setScenes={() => {}}
      initialVoice={null}
      sceneIdsWithShots={new Set(['s1', 's2'])}
    />,
  )
}

describe('<NarrationPanel> — per-scene narration', () => {
  it('shows the per-scene narration section listing only scenes with a real script', () => {
    renderPanel()
    expect(screen.getByText('Scene narration')).toBeInTheDocument()
    // s1 + s2 have scripts; s3 is whitespace-only → its text never appears
    expect(screen.getByText('Our hero arrives at dawn.')).toBeInTheDocument()
    expect(screen.getByText('The storm finally breaks.')).toBeInTheDocument()
  })

  it('surfaces each scene\'s voiced / not-voiced status', () => {
    renderPanel()
    // s2 is narration_status 'ready' → "voiced"; s1 'none' → "not voiced"
    expect(screen.getByText('voiced')).toBeInTheDocument()
    expect(screen.getByText('not voiced')).toBeInTheDocument()
  })

  it('offers a per-scene Rewrite-script control', () => {
    renderPanel()
    expect(screen.getAllByRole('button', { name: /Rewrite script/i }).length).toBeGreaterThan(0)
  })
})
