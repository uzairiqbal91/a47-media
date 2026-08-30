'use client'

import { useState } from 'react'
import { ImageIcon, Mic, Video } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import {
  completeCreatorOnboarding,
  CREATOR_ONBOARDING_PREFILL_STORAGE_KEY,
  type CreatorMode,
  type OnboardingDraft,
} from '@/lib/onboarding/creator-onboarding'

const MODES: Array<{ mode: CreatorMode; label: string; description: string; icon: typeof ImageIcon }> = [
  { mode: 'image', label: 'Image', description: 'Turn an idea into an original visual.', icon: ImageIcon },
  { mode: 'video', label: 'Video', description: 'Create a short, shareable video.', icon: Video },
  { mode: 'voice', label: 'Voice', description: 'Produce a natural voiceover.', icon: Mic },
]

const STUDIO_ROUTES: Record<CreatorMode, string> = {
  image: '/dashboard/ai-images',
  video: '/dashboard/ai-videos',
  voice: '/dashboard/ai-voice',
}

function draftFor(mode: CreatorMode, prompt: string, referenceUrl: string): OnboardingDraft {
  if (mode === 'voice') return { mode, script: prompt }
  return { mode, prompt, ...(referenceUrl.trim() ? { referenceUrl: referenceUrl.trim() } : {}) }
}

export function CreatorOnboarding() {
  const router = useRouter()
  const [mode, setMode] = useState<CreatorMode | null>(null)
  const [step, setStep] = useState(1)
  const [prompt, setPrompt] = useState('')
  const [referenceUrl, setReferenceUrl] = useState('')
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
      sessionStorage.setItem(
        CREATOR_ONBOARDING_PREFILL_STORAGE_KEY,
        JSON.stringify({ draft: draftFor(mode, prompt, referenceUrl), expiresAt: Date.now() + 10 * 60 * 1000 }),
      )
      router.replace(STUDIO_ROUTES[mode])
    } catch {
      setError('We could not save your choice. Please try again.')
      setIsSubmitting(false)
    }
  }

  const promptLabel = mode === 'voice' ? 'Write your voiceover script' : `Describe your ${mode}`

  return (
    <main className="min-h-screen bg-background px-6 py-10 sm:px-8 lg:flex lg:items-center lg:justify-center">
      <section className="mx-auto w-full max-w-2xl" aria-labelledby="onboarding-title">
        <div className="mb-16 flex items-center justify-between">
          <span className="font-sans text-4xl font-bold tracking-tight text-primary">A47</span>
          <span className="inline-flex min-h-11 items-center gap-2 rounded-full border border-border px-4 text-base font-medium text-foreground">
            <span className="text-primary" aria-hidden="true">ϟ</span>
            30 credits
          </span>
        </div>

        <div className="mb-10">
          <p className="text-base font-semibold text-primary">Step {step} of 2</p>
          <div className="mt-4 h-px bg-border" aria-hidden="true">
            <div className={cn('h-px bg-primary transition-all', step === 1 ? 'w-1/2' : 'w-full')} />
          </div>
          <h1 id="onboarding-title" className="mt-10 font-display text-3xl font-medium text-foreground sm:text-5xl">
            {step === 1 ? 'What would you like to create?' : `Start with ${mode}`}
          </h1>
          <p className="mt-5 text-base text-muted-foreground sm:text-lg">
            {step === 1 ? 'Choose a starting point. You can switch anytime.' : 'Add a starting point. You can refine it in the studio.'}
          </p>
        </div>

        {step === 1 ? (
          <div className="space-y-3">
            {MODES.map(({ mode: option, label, description, icon: Icon }) => (
              <button
                key={option}
                type="button"
                onClick={() => setMode(option)}
                aria-label={label}
                aria-pressed={mode === option}
                className={cn(
                  'flex min-h-11 w-full items-center gap-4 border p-5 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  mode === option ? 'border-primary' : 'border-border',
                )}
              >
                <Icon className={cn('h-8 w-8', mode === option ? 'text-primary' : 'text-foreground')} aria-hidden="true" />
                <span className="flex-1">
                  <span className="block font-display text-2xl font-medium text-foreground">{label}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">{description}</span>
                </span>
                <span className={cn('h-6 w-6 rounded-full border-2', mode === option ? 'border-primary bg-primary ring-4 ring-primary/15' : 'border-border')} aria-hidden="true" />
              </button>
            ))}
            <Button className="mt-8 min-h-14 w-full text-lg" disabled={!mode} onClick={() => setStep(2)}>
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
            {mode !== 'voice' && (
              <div className="space-y-2">
                <Label htmlFor="onboarding-reference">Reference image URL (optional)</Label>
                <Input id="onboarding-reference" value={referenceUrl} onChange={(event) => setReferenceUrl(event.target.value)} type="url" />
              </div>
            )}
            <div className="flex gap-3">
              <Button variant="outline" className="min-h-11 flex-1" onClick={() => setStep(1)} disabled={isSubmitting}>
                Back
              </Button>
              <Button className="min-h-11 flex-1" onClick={startCreating} disabled={isSubmitting}>
                Start creating
              </Button>
            </div>
          </div>
        )}

        {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}

        <Button variant="ghost" className="mt-6 min-h-11 w-full" onClick={skip} disabled={isSubmitting}>
          Skip for now
        </Button>
      </section>
    </main>
  )
}
