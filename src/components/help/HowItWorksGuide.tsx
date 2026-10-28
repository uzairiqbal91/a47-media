'use client'

import Link from 'next/link'
import { useState, type MouseEventHandler } from 'react'
import { ArrowRight, ChevronLeft } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  GuideMotionControls,
  GUIDE_FOCUS,
  HowItWorksDemo,
  useGuideAnimation,
} from './HowItWorksDemo'
import styles from './HowItWorks.module.css'
import { PlainButton } from '@/components/ui/plain-button'

const linkClass =
  'text-primary underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-stage-accent dark:focus-visible:ring-stage-accent'

export function howItWorksSteps(
  onNavigate?: MouseEventHandler<HTMLAnchorElement>,
) {
  return [
    {
      title: 'Pick a tool',
      headline: 'What would you like to make?',
      description: (
        <>
          Choose{' '}
          <Link
            className={linkClass}
            href="/dashboard/ai-images"
            onClick={onNavigate}
          >
            Image Studio
          </Link>
          ,{' '}
          <Link
            className={linkClass}
            href="/dashboard/ai-videos"
            onClick={onNavigate}
          >
            Video Studio
          </Link>
          , or{' '}
          <Link
            className={linkClass}
            href="/dashboard/ai-audio"
            onClick={onNavigate}
          >
            Audio Studio
          </Link>{' '}
          for what you want to make.
        </>
      ),
    },
    {
      title: 'Describe it and generate',
      headline: 'Describe it. Then press Generate.',
      description: (
        <>Type what you want to make (your “prompt”), then choose Generate.</>
      ),
    },
    {
      title: 'Find it in your Library',
      headline: 'Your creations have a home.',
      description: (
        <>
          Your finished creations are saved in your{' '}
          <Link
            className={linkClass}
            href="/dashboard/library"
            onClick={onNavigate}
          >
            Library
          </Link>
          . Open them to download or use again.
        </>
      ),
    },
    {
      title: 'Know your weekly usage',
      headline: 'Keep an eye on your weekly usage.',
      description: (
        <>
          Creating media uses your plan’s allowance, which resets each week.
          Open{' '}
          <Link
            className={linkClass}
            href="/dashboard/settings?tab=usage"
            onClick={onNavigate}
          >
            Settings → Usage
          </Link>{' '}
          to see what you have left and when it resets.
        </>
      ),
    },
  ]
}

export function HowItWorksGuide({
  initialStep = 0,
  onDismiss,
  onNavigate,
  onCloseAutoFocus,
}: {
  initialStep?: number
  onDismiss: () => void
  onNavigate?: MouseEventHandler<HTMLAnchorElement>
  onCloseAutoFocus?: (event: Event) => void
}) {
  const [open, setOpen] = useState(true)
  const [step, setStep] = useState(initialStep)
  const [restart, setRestart] = useState(0)
  const { phase, playing, setPlaying, reduced } = useGuideAnimation(
    restart,
    open,
  )
  function chooseStep(index: number) {
    setStep(index)
    setRestart((value) => value + 1)
  }
  function dismiss() {
    setOpen(false)
    onDismiss()
  }
  const steps = howItWorksSteps((event) => {
    onNavigate?.(event)
    dismiss()
  })
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) dismiss()
      }}
    >
      <DialogContent
        kind="form"
        className={`theme-creator ${styles.root} ${styles.dialog} max-h-[calc(100dvh-2rem)] w-[calc(100%-1.5rem)] gap-0 rounded-card p-0 dark:border-stage-border dark:bg-stage dark:text-stage-foreground sm:max-w-[680px]`}
        data-playing={playing && !reduced}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogTitle className="sr-only">How it works</DialogTitle>
        <DialogDescription className="sr-only">
          Make your first creation in four simple steps.
        </DialogDescription>
        <HowItWorksDemo step={step} phase={phase} still={reduced} />
        <div className="guide-content">
          <nav className="step-progress" aria-label="Guide steps">
            {steps.map(({ title }, index) => (
              <PlainButton
                type="button"
                key={title}
                aria-label={`Step ${index + 1}: ${title}`}
                aria-current={index === step ? 'step' : undefined}
                className={`${index <= step ? 'reached' : ''} ${GUIDE_FOCUS}`}
                onClick={() => chooseStep(index)}
              >
                <span />
              </PlainButton>
            ))}
          </nav>
          <div className="guide-copy" aria-live="polite" aria-atomic="true">
            <p className="step-label">
              Step {step + 1} of 4 <span>{steps[step].title}</span>
            </p>
            <h2>{steps[step].headline}</h2>
            <p>{steps[step].description}</p>
          </div>
          <div className="guide-actions">
            <GuideMotionControls
              playing={playing}
              reduced={reduced}
              onToggle={() => setPlaying(!playing)}
              onReplay={() => {
                setRestart((value) => value + 1)
                setPlaying(true)
              }}
            />
            <div className="step-actions">
              {step > 0 && (
                <PlainButton
                  type="button"
                  className={`back-button ${GUIDE_FOCUS}`}
                  onClick={() => chooseStep(step - 1)}
                >
                  <ChevronLeft size={15} />
                  Back
                </PlainButton>
              )}
              <PlainButton
                type="button"
                className={`primary-button ${GUIDE_FOCUS}`}
                onClick={() => (step < 3 ? chooseStep(step + 1) : dismiss())}
              >
                {step < 3 ? 'Next' : 'Start creating'}
                <ArrowRight size={16} />
              </PlainButton>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
