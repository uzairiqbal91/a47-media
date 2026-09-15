'use client'

import type { ComponentProps, ComponentType } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { VoiceStudio } from '@/components/ai-voice/VoiceStudio'
import type { AudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { parseAudioStudioMode, type AudioStudioMode, type PublicAudioScene } from '@/lib/ai/audio-scene-model'
import { AudioModeSwitcher } from './AudioModeSwitcher'

export interface SoundSceneStudioSlotProps {
  active: boolean
  mode: AudioStudioMode
  onModeChange(mode: AudioStudioMode): void
  feature: AudioSceneFeature
  initialGenerations: PublicAudioScene[]
}

export interface AudioStudioProps {
  feature: AudioSceneFeature
  voiceover: Omit<ComponentProps<typeof VoiceStudio>, 'active' | 'modeSwitcher'>
  soundScene: Pick<SoundSceneStudioSlotProps, 'initialGenerations'>
  SoundSceneComponent?: ComponentType<SoundSceneStudioSlotProps>
}

// Task 8 replaces this slot with the composer; the shell owns mode lifetime.
function SoundScenePlaceholder({ mode, onModeChange }: SoundSceneStudioSlotProps) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6">
      <AudioModeSwitcher mode={mode} onChange={onModeChange} />
      <h2 className="mt-6 font-display text-xl font-semibold">Sound Scene</h2>
    </div>
  )
}

export function AudioStudio({ feature, voiceover, soundScene, SoundSceneComponent = SoundScenePlaceholder }: AudioStudioProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const mode = parseAudioStudioMode(searchParams.get('mode'), feature.soundScene)
  const selectMode = (next: AudioStudioMode) => {
    router.replace(`/dashboard/ai-audio?mode=${next}`, { scroll: false })
  }
  return (
    <>
      {feature.soundScene && (
        <section hidden={mode !== 'sound-scene'} aria-hidden={mode !== 'sound-scene'}
          className={mode === 'sound-scene' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
          <SoundSceneComponent {...soundScene} feature={feature} active={mode === 'sound-scene'} mode={mode} onModeChange={selectMode} />
        </section>
      )}
      <section hidden={mode !== 'voiceover'} aria-hidden={mode !== 'voiceover'}
        className={mode === 'voiceover' ? 'flex min-h-0 flex-1 flex-col' : 'hidden'}>
        <VoiceStudio {...voiceover} active={mode === 'voiceover'}
          modeSwitcher={feature.soundScene ? <AudioModeSwitcher mode={mode} onChange={selectMode} /> : undefined} />
      </section>
    </>
  )
}
