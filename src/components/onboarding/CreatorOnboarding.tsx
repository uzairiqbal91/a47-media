'use client'

import Image from 'next/image'
import { useState } from 'react'
import { Check, ImageIcon, Mic, Video, Zap } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import {
  completeCreatorOnboarding,
  type CreatorMode,
  type OnboardingDraft,
} from '@/lib/onboarding/creator-onboarding'
import { saveCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { DEFAULT_CREDIT_BALANCE } from '@/lib/credits/constants'

const MODES: Array<{
  mode: CreatorMode
  label: string
  description: string
  icon: typeof ImageIcon
  previewSrc: string
}> = [
  {
    mode: 'image',
    label: 'Image',
    description: 'Turn an idea into a visual.',
    icon: ImageIcon,
    previewSrc: '/inspiration/images/monumental-gateway.webp',
  },
  {
    mode: 'video',
    label: 'Video',
    description: 'Bring a scene or image to life.',
    icon: Video,
    previewSrc: '/inspiration/images/sea-turtle.webp',
  },
  {
    mode: 'voice',
    label: 'Audio',
    description: 'Create sound scenes and voiceovers.',
    icon: Mic,
    previewSrc: '/inspiration/images/floral-portrait.webp',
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
    }
  }

  const startCreating = async () => {
    if (!mode) return
    setError(null)
    setIsSubmitting(true)
    try {
      await completeCreatorOnboarding(mode)
      saveCreationPrefill(draftFor(mode, prompt, soundSceneEnabled))
      router.replace(STUDIO_ROUTES[mode])
    } catch {
      setError('We could not save your choice. Please try again.')
      setIsSubmitting(false)
    }
  }

  const promptLabel = mode === 'voice' ? (soundSceneEnabled ? 'Describe your sound scene' : 'Write your voiceover script') : `Describe your ${mode}`

  return (
    <main className="theme-creator min-h-screen bg-background px-5 py-5 sm:px-8 lg:flex lg:items-center lg:justify-center lg:px-12 lg:py-10">
      <section
        className={cn('mx-auto w-full', step === 1 ? 'max-w-7xl' : 'max-w-2xl')}
        aria-labelledby="onboarding-title"
      >
        <div className="mb-10 flex items-center justify-between md:mb-12 lg:fixed lg:inset-x-8 lg:top-8">
          <span className="font-sans text-4xl font-black tracking-[-0.08em] text-primary">A47</span>
          <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-4 text-base font-medium text-foreground">
            <Zap className="h-5 w-5 text-primary" aria-hidden="true" />
            {DEFAULT_CREDIT_BALANCE} credits
          </span>
        </div>

        <div className={cn('mb-6 md:mb-9', step === 1 && 'md:text-center')}>
          <p className="text-base font-semibold text-primary md:text-sm">Step {step} of 2</p>
          <div className="mt-4 h-px bg-border md:hidden" aria-hidden="true">
            <div className={cn('h-1 bg-primary transition-all', step === 1 ? 'w-1/2' : 'w-full')} />
          </div>
          {step === 1 && (
            <p className="mt-6 hidden text-5xl font-semibold tracking-[-0.04em] text-foreground md:block">
              Welcome to A47
            </p>
          )}
          <h1
            id="onboarding-title"
            className="mt-8 !font-display text-[2.5rem] font-medium leading-[1.05] tracking-[-0.035em] text-foreground sm:text-5xl md:mt-3 md:!font-sans md:text-4xl md:font-medium"
          >
            {step === 1 ? 'What would you like to create?' : `Start with ${mode === 'voice' ? 'audio' : mode}`}
          </h1>
          <p className="mt-4 text-base leading-relaxed text-foreground sm:text-lg md:text-muted-foreground">
            {step === 1
              ? 'Choose a starting point. You can switch anytime.'
              : 'Add a starting point. You can refine it in the studio.'}
          </p>
        </div>

        {step === 1 ? (
          <div>
            <div className="grid gap-3 md:grid-cols-3 md:gap-5">
              {MODES.map(
                ({ mode: option, label, description, icon: Icon, previewSrc }) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setMode(option)}
                    aria-label={label}
                    aria-pressed={mode === option}
                    className={cn(
                      'group relative flex min-h-11 w-full items-center gap-4 overflow-hidden rounded-xl border p-4 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:flex-col md:items-stretch md:gap-0 md:p-0',
                      mode === option ? 'border-primary ring-1 ring-primary' : 'border-border',
                    )}
                  >
                    <span className="relative hidden aspect-[4/3] w-full overflow-hidden bg-muted md:block">
                      <Image
                        src={previewSrc}
                        alt=""
                        fill
                        sizes="(min-width: 768px) 30vw, 0px"
                        className="object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                      />
                    </span>
                    <Icon
                      className={cn(
                        'h-9 w-9 shrink-0 md:hidden',
                        mode === option ? 'text-primary' : 'text-foreground',
                      )}
                      aria-hidden="true"
                    />
                    <span className="flex flex-1 items-center gap-4 md:p-5">
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2 text-2xl font-semibold text-foreground">
                          <Icon
                            className={cn(
                              'hidden h-6 w-6 md:block',
                              mode === option ? 'text-primary' : 'text-muted-foreground',
                            )}
                            aria-hidden="true"
                          />
                          {label}
                        </span>
                        <span className="mt-1 block text-sm text-muted-foreground">
                          {option === 'voice' && !soundSceneEnabled ? 'Create natural speech from a script.' : description}
                        </span>
                      </span>
                      <span
                        className={cn(
                          'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2',
                          mode === option
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border',
                        )}
                        aria-hidden="true"
                      >
                        {mode === option && <Check className="h-4 w-4" />}
                      </span>
                    </span>
                  </button>
                ),
              )}
            </div>
            <Button
              className="mx-auto mt-6 min-h-14 w-full text-lg md:mt-8 md:block md:max-w-sm"
              disabled={!mode}
              onClick={() => setStep(2)}
            >
              Continue
            </Button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="onboarding-prompt">{promptLabel}</Label>
              <textarea
                id="onboarding-prompt"
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                className="min-h-32 w-full rounded-sm border border-input bg-transparent px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div className="flex gap-3">
              <Button
                variant="outline"
                className="min-h-11 flex-1"
                onClick={() => setStep(1)}
                disabled={isSubmitting}
              >
                Back
              </Button>
              <Button className="min-h-11 flex-1" onClick={startCreating} disabled={isSubmitting}>
                Start creating
              </Button>
            </div>
          </div>
        )}

        {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}

        <Button
          variant="ghost"
          className="mx-auto mt-2 flex min-h-11 w-full md:mt-5 md:max-w-sm"
          onClick={skip}
          disabled={isSubmitting}
        >
          Skip for now
        </Button>
      </section>
    </main>
  )
}
