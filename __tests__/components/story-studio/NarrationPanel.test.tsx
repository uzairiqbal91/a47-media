/**
 * <NarrationPanel> — review the spoken script before generating (gap D).
 *
 * Pins that the per-scene narration script is reviewable (collapsed by default,
 * expands to show each scene's text + voiced/failed status) so the user sees
 * what will be voiced before spending the TTS call.
 */
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { NarrationPanel } from '@/components/story-studio/NarrationPanel'
import type { StorySceneWithMeta } from '@/types/story-studio'

const scenes = [
  { id: 's1', scene_number: 1, script_text: 'Our hero arrives at dawn.', narration_status: 'none' },
  { id: 's2', scene_number: 2, script_text: 'The storm finally breaks.', narration_status: 'ready' },
  { id: 's3', scene_number: 3, script_text: '   ', narration_status: 'none' }, // no real script → excluded
] as unknown as StorySceneWithMeta[]

function renderPanel() {
  return render(
    <NarrationPanel episodeId="e1" projectId="p1" scenes={scenes} setScenes={() => {}} initialVoice={null} />,
  )
}

describe('<NarrationPanel> — script preview', () => {
  it('offers a "Review narration script" toggle counting only scenes with a script', () => {
    renderPanel()
    // s1 + s2 have scripts; s3 is whitespace-only → 2 scenes
    expect(screen.getByRole('button', { name: /Review narration script \(2 scenes\)/i })).toBeInTheDocument()
  })

  it('is collapsed by default (script text hidden)', () => {
    renderPanel()
    expect(screen.queryByText('Our hero arrives at dawn.')).not.toBeInTheDocument()
  })

  it('reveals each scene script + its status when expanded', () => {
    renderPanel()
    fireEvent.click(screen.getByRole('button', { name: /Review narration script/i }))
    expect(screen.getByText('Our hero arrives at dawn.')).toBeInTheDocument()
    expect(screen.getByText('The storm finally breaks.')).toBeInTheDocument()
    // s2 is narration_status 'ready' → "voiced" pill; s1 'none' → "not voiced"
    expect(screen.getByText('voiced')).toBeInTheDocument()
    expect(screen.getByText('not voiced')).toBeInTheDocument()
  })
})
