'use client'

import Image from 'next/image'
import { useRef, useState } from 'react'
import { ImageIcon, Mic, Video, Zap } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  completeCreatorOnboarding,
  type CreatorMode,
  type OnboardingDraft,
} from '@/lib/onboarding/creator-onboarding'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { STARTER_IDEAS } from '@/lib/onboarding/starter-ideas'
import { Chip } from '@/components/ui/chip'

import { useRadioGroup } from '@/hooks/use-radio-group'
import { ChoiceCard } from '@/components/account/choice-card'

/** O1: Figma's order, each card with a real A47 output. */
const MODES: Array<{
  mode: CreatorMode
  label: string
  description: string
  icon: typeof ImageIcon
  coverSrc: string
}> = [
  {
    mode: 'video',
    label: 'Video',
    description: 'Bring a scene or image to life.',
    icon: Video,
    coverSrc: '/studio/outputs/run.jpg',
  },
  {
    mode: 'image',
    label: 'Image',
    description: 'Turn an idea into a visual.',
    icon: ImageIcon,
    coverSrc: '/studio/outputs/perfume.jpg',
  },
  {
    mode: 'voice',
    label: 'Audio',
    description: 'Create sound scenes and voiceovers.',
    icon: Mic,
    coverSrc: '/studio/voice-cover.jpg',
  },
]

const STUDIO_ROUTES: Record<CreatorMode, string> = {
  image: '/dashboard/ai-images',
  video: '/dashboard/ai-videos',
  voice: '/dashboard/ai-audio',
}

function draftFor(mode: CreatorMode, prompt: string, soundSceneEnabled: boolean): OnboardingDraft {
  if (mode === 'voice') return soundSceneEnabled ? { mode: 'sound-scene', prompt } : { mode: 'voice', script: prompt }
  return { mode, prompt }
}

const STUDIO_NAMES: Record<CreatorMode, string> = { image: 'Image Studio', video: 'Video Studio', voice: 'Audio Studio' }

export function CreatorOnboarding({ soundSceneEnabled = false }: { soundSceneEnabled?: boolean }) {
  const router = useRouter()
  const [mode, setMode] = useState<CreatorMode | null>(null)
  const [step, setStep] = useState(1)
  const [prompt, setPrompt] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const skip = async () => {
    setError(null)
    setIsSubmitting(true)
    try {
      await completeCreatorOnboarding(null)
      router.replace('/dashboard')
    } catch {
      setError('We could not save your choice. Please try again.')
      setIsSubmitting(false)
      startingRef.current = false
    }
  }

  const startingRef = useRef(false)
  const startCreating = async (idea?: string) => {
    // A double-tap must not save the choice twice (the disabled state lands a render later).
    if (!mode || startingRef.current) return
    startingRef.current = true
    setError(null)
    setIsSubmitting(true)
    try {
      await completeCreatorOnboarding(mode)
      saveCreationPrefill(draftFor(mode, idea ?? prompt, soundSceneEnabled))
      router.replace(STUDIO_ROUTES[mode])
    } catch {
      setError('We could not save your choice. Please try again.')
      setIsSubmitting(false)
    }
  }

  // ENG-2250: one tap fills the idea and opens the studio. Audio ideas are sound scenes, so they
  // only show when Audio opens the sound-scene studio (otherwise the box is a voiceover script).
  const starterIdeas = mode && (mode !== 'voice' || soundSceneEnabled) ? STARTER_IDEAS[mode] : []
  const promptLabel = mode === 'voice' ? (soundSceneEnabled ? 'Describe your sound scene' : 'Write your voiceover script') : `Describe your ${mode}`
  const { getRadioProps } = useRadioGroup<CreatorMode>({
    options: MODES.map((item) => item.mode),
    value: mode ?? 'video',
    onChange: setMode,
  })

  const skipButton = (
    <Button type="button" kind="ghost" onClick={skip} disabled={isSubmitting} className="h-11 text-muted-foreground hover:text-muted-foreground hover-fine:text-foreground">
      Skip for now
    </Button>
  )
  return (
    <main className="theme-creator flex min-h-screen flex-col bg-background">
      <header className="flex items-center justify-between px-6 py-6 lg:px-12">
        <Image src="/brand/a47-media-horizontal-two-tone.svg" alt="A47 Media" width={132} height={28} priority />
        {skipButton}
      </header>
      <section aria-labelledby="onboarding-title" className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center gap-8 px-6 pb-16 pt-4 text-center">
        <div className="flex w-full max-w-xs flex-col items-center gap-2">
          <p className="type-eyebrow text-primary">{step} of 2</p>
          <div aria-hidden="true" className="h-1 w-full overflow-hidden rounded-pill bg-muted">
            <div className={cn('h-full rounded-pill bg-primary transition-[width] duration-300 motion-reduce:transition-none', step === 1 ? 'w-1/2' : 'w-full')} />
          </div>
        </div>
        {step === 1 ? (
          <>
            <div className="flex flex-col items-center gap-3">
              <span className="type-label-md inline-flex h-8 items-center gap-2 rounded-pill bg-accent px-4 text-primary">
                <Zap className="size-4" aria-hidden="true" strokeWidth={1.75} />
                Free usage every week
              </span>
              <h1 id="onboarding-title" className="type-display-lg text-foreground">Welcome to A47</h1>
              <p id="onboarding-question" className="type-body-lg text-muted-foreground">What do you want to make first? You can switch anytime.</p>
            </div>
            <div role="radiogroup" aria-labelledby="onboarding-question" className="grid w-full gap-5 md:grid-cols-3">
              {MODES.map(({ mode: option, label, description, icon, coverSrc }) => (
                <ChoiceCard
                  key={option}
                  title={label}
                  line={option === 'voice' && !soundSceneEnabled ? 'Create natural speech from a script.' : description}
                  icon={icon}
                  coverSrc={coverSrc}
                  picked={mode === option}
                  radioProps={{ ...getRadioProps(option), 'aria-checked': mode === option }}
                />
              ))}
            </div>
            <Button type="button" kind="primary" className={cn('w-full max-w-sm')} disabled={!mode} onClick={() => setStep(2)}>
              Continue
            </Button>
          </>
        ) : (
          <>
            <div className="flex flex-col items-center gap-3">
              <h1 id="onboarding-title" className="type-display-lg text-foreground">Give it a starting point</h1>
              <p className="type-body-lg text-muted-foreground">Add an idea now. You can refine it in the studio.</p>
            </div>
            {starterIdeas.length > 0 && (
              <div className="flex w-full max-w-2xl flex-col gap-2 text-left">
                <p className="type-label-md text-foreground">Try one of these</p>
                <ul role="list" aria-label="Starter ideas" className="flex flex-wrap gap-2">
                  {starterIdeas.map((idea) => (
                    <li key={idea.label}>
                      <Chip
                        kind="filter-light"
                        title={idea.prompt}
                        disabled={isSubmitting}
                        onClick={() => void startCreating(idea.prompt)}
                      >
                        {idea.label}
                      </Chip>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex w-full max-w-2xl flex-col gap-2 text-left">
              <label htmlFor="onboarding-prompt" className="type-label-md text-foreground">{promptLabel}</label>
              <textarea
                id="onboarding-prompt"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                rows={6}
                className="type-body-md min-h-40 w-full rounded-control bg-muted p-4 text-foreground placeholder:text-placeholder focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div className="flex w-full max-w-2xl gap-3">
              <Button type="button" kind="secondary" className={cn('flex-1')} onClick={() => setStep(1)} disabled={isSubmitting}>
                Back
              </Button>
              <Button type="button" kind="primary" className={cn('flex-1')} onClick={() => void startCreating()} disabled={isSubmitting}>
                {mode ? `Continue to ${STUDIO_NAMES[mode]}` : 'Start creating'}
              </Button>
            </div>
          </>
        )}
        {error && <p role="alert" className="type-body-sm text-destructive">{error}</p>}
      </section>
    </main>
  )
}
