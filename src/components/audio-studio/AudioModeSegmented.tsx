'use client'

import { Segmented } from '@/components/creation/segmented'
import type { AudioStudioMode } from '@/lib/ai/audio-scene-model'

const LABELS: Record<AudioStudioMode, string> = { 'sound-scene': 'Sound scene', voiceover: 'Voiceover', music: 'Music' }

/** The new look's Audio mode switch (AU07/AU08): the AudioModeSwitcher dropdown as a Segmented. */
export function AudioModeSegmented({ mode, onChange, availableModes }: {
  mode: AudioStudioMode
  onChange(mode: AudioStudioMode): void
  availableModes: readonly AudioStudioMode[]
}) {
  return (
    <Segmented
      label="Audio mode"
      options={availableModes.map((value) => ({ value, label: LABELS[value] }))}
      value={mode}
      onChange={onChange}
    />
  )
}
