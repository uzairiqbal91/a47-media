'use client'

/**
 * A47 New Direction · Settings › Preferences (Figma S3, 91:1551). New tab, Fish 28 Sep: default studio only.
 * Saves through the existing POST /api/onboarding/complete ({ mode }), which updates
 * publishers.preferred_creation_mode once onboarding is done (null is refused there, so there's no "none").
 * The drawn email toggles are hidden until a notification-preferences table and the emails exist (TBC, Ken).
 */

import { useState } from 'react'
import { ImageIcon, Mic, Video } from 'lucide-react'
import { ChoiceCard } from '@/components/account/choice-card'
import { useRadioGroup } from '@/hooks/use-radio-group'
import { completeCreatorOnboarding, type CreatorMode } from '@/lib/onboarding/creator-onboarding'

const OPTIONS: Array<{ mode: CreatorMode; title: string; line: string; icon: typeof ImageIcon }> = [
  { mode: 'image', title: 'Image Studio', line: 'Open Create on images.', icon: ImageIcon },
  { mode: 'video', title: 'Video Studio', line: 'Open Create on video.', icon: Video },
  { mode: 'voice', title: 'Audio Studio', line: 'Open Create on sound scenes and voiceovers.', icon: Mic },
]

function asMode(value: string | null | undefined): CreatorMode | null {
  return value === 'image' || value === 'video' || value === 'voice' ? value : null
}

export function PreferencesTab({ initialMode }: { initialMode?: string | null }) {
  const [mode, setMode] = useState<CreatorMode | null>(asMode(initialMode))
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')

  const choose = async (next: CreatorMode) => {
    const previous = mode
    setMode(next)
    setStatus('saving')
    try {
      await completeCreatorOnboarding(next)
      setStatus('saved')
    } catch {
      setMode(previous)
      setStatus('error')
    }
  }

  const { getRadioProps } = useRadioGroup<CreatorMode>({
    options: OPTIONS.map((option) => option.mode),
    value: mode ?? 'image',
    onChange: (next) => void choose(next),
  })

  return (
    <section aria-labelledby="default-studio-heading" className="flex flex-col gap-4">
      <div>
        <h3 id="default-studio-heading" className="type-title-lg text-foreground">Default studio</h3>
        <p className="type-body-sm mt-1 text-muted-foreground">Where Create opens when you haven’t picked a studio.</p>
      </div>
      <div role="radiogroup" aria-labelledby="default-studio-heading" className="flex flex-col gap-3">
        {OPTIONS.map((option) => (
          <ChoiceCard
            key={option.mode}
            layout="compact"
            title={option.title}
            line={option.line}
            icon={option.icon}
            picked={mode === option.mode}
            radioProps={{ ...getRadioProps(option.mode), 'aria-checked': mode === option.mode }}
          />
        ))}
      </div>
      <p role="status" className="type-body-sm min-h-5 text-muted-foreground">
        {status === 'saving' ? 'Saving…' : status === 'saved' ? 'Saved.' : ''}
      </p>
      {status === 'error' && <p role="alert" className="type-body-sm text-destructive">We could not save your choice. Please try again.</p>}
    </section>
  )
}
