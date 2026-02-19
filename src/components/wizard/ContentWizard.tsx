'use client'

import { useState, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { Step1SelectArticle } from './Step1SelectArticle'
import { Step2SelectLens } from './Step2SelectLens'
import { Step3SelectFormat } from './Step3SelectFormat'
import { Step4GenerateAngles } from './Step4GenerateAngles'
import { Step6ReviewStoryboard } from './Step6ReviewStoryboard'
import { Step7GenerateContent } from './Step7GenerateContent'

interface ContentWizardProps {
  userId: string
  lenses: any[]
  formats: any[]
  preselectedArticle?: any
  preselectedLens?: any
  autoOpenSearch?: boolean
}

export interface WizardData {
  article: any | null
  lens: any | null
  format: any | null
  angles: any[] | null
  selectedAngle: number | null
  storyboard: any | null
  content: any | null
  runId: string | null
  generatedImages: string[] | null // Blob URLs from n8n webhook
}

interface StepDef {
  id: string
  title: string
  description: string
}

const ALL_STEPS: StepDef[] = [
  { id: 'article', title: 'Select Article', description: 'Choose news to transform' },
  { id: 'lens', title: 'Select Lens', description: 'Apply your brand voice' },
  { id: 'format', title: 'Select Format', description: 'Choose output format' },
  { id: 'angles', title: 'Generate Angles', description: 'Pick story angle' },
  { id: 'storyboard', title: 'Review Storyboard', description: 'Preview outline' },
  { id: 'content', title: 'Generate Content', description: 'Create final output' },
]

// Text and audio formats skip the storyboard step (angle → content directly)
function isTextFormat(format: any): boolean {
  return format?.format === 'text'
}

function isAudioFormat(format: any): boolean {
  return format?.format === 'audio'
}

export function ContentWizard({
  userId,
  lenses,
  formats,
  preselectedArticle,
  preselectedLens,
  autoOpenSearch
}: ContentWizardProps) {
  const router = useRouter()
  const [currentStepIndex, setCurrentStepIndex] = useState(0)
  const [maxStepReached, setMaxStepReached] = useState(0)
  const [wizardData, setWizardData] = useState<WizardData>({
    article: preselectedArticle || null,
    lens: preselectedLens || null,
    format: null,
    angles: null,
    selectedAngle: null,
    storyboard: null,
    content: null,
    runId: null,
    generatedImages: null,
  })

  // Compute active steps based on selected format
  const steps = useMemo(() => {
    if (isTextFormat(wizardData.format) || isAudioFormat(wizardData.format)) {
      return ALL_STEPS.filter(s => s.id !== 'storyboard')
    }
    return ALL_STEPS
  }, [wizardData.format])

  const currentStep = steps[currentStepIndex]

  const updateWizardData = (updates: Partial<WizardData>) => {
    setWizardData(prev => ({ ...prev, ...updates }))
  }

  const goToStepIndex = (index: number) => {
    if (index >= 0 && index < steps.length) {
      setCurrentStepIndex(index)
    }
  }

  const nextStep = () => {
    if (currentStepIndex < steps.length - 1) {
      const next = currentStepIndex + 1
      setCurrentStepIndex(next)
      setMaxStepReached(prev => Math.max(prev, next))
    }
  }

  const prevStep = () => {
    if (currentStepIndex > 0) {
      setCurrentStepIndex(currentStepIndex - 1)
    }
  }

  const handleCancel = () => {
    router.push('/dashboard')
  }

  return (
    <div>
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">
          Create Content
        </h1>
        <p className="text-neutral-600">
          Transform news articles into your brand voice
        </p>
      </div>

      {/* Progress Indicator */}
      <div className="mb-8 bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-6 shadow-lg shadow-black/5">
        <div className="flex items-center justify-between mb-4">
          {steps.map((step, index) => (
            <div key={step.id} className="flex items-center flex-1">
              {/* Step Circle */}
              <button
                onClick={() => index !== currentStepIndex && index <= maxStepReached && goToStepIndex(index)}
                disabled={index > maxStepReached}
                className={`
                  w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm transition-all
                  ${index === currentStepIndex
                    ? 'bg-brand text-white scale-110 shadow-lg'
                    : index <= maxStepReached
                    ? 'bg-emerald-500 text-white hover:scale-105 cursor-pointer'
                    : 'bg-neutral-200 text-neutral-500 cursor-not-allowed'
                  }
                `}
              >
                {index <= maxStepReached && index !== currentStepIndex ? (
                  <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                ) : (
                  index + 1
                )}
              </button>

              {/* Connector Line */}
              {index < steps.length - 1 && (
                <div className={`
                  flex-1 h-1 mx-2 transition-all
                  ${index < maxStepReached ? 'bg-emerald-500' : 'bg-neutral-200'}
                `} />
              )}
            </div>
          ))}
        </div>

        {/* Current Step Info */}
        <div className="text-center">
          <p className="text-sm font-semibold text-brand mb-1">
            Step {currentStepIndex + 1} of {steps.length}
          </p>
          <h2 className="text-xl font-bold text-neutral-900 mb-1">
            {currentStep.title}
          </h2>
          <p className="text-sm text-neutral-600">
            {currentStep.description}
          </p>
        </div>
      </div>

      {/* Step Content */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 overflow-hidden">
        {currentStep.id === 'article' && (
          <Step1SelectArticle
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            userId={userId}
            nextStep={nextStep}
            onCancel={handleCancel}
            autoOpenSearch={autoOpenSearch}
          />
        )}
        {currentStep.id === 'lens' && (
          <Step2SelectLens
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            lenses={lenses}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )}
        {currentStep.id === 'format' && (
          <Step3SelectFormat
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            userId={userId}
            formats={formats}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )}
        {currentStep.id === 'angles' && (
          <Step4GenerateAngles
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            userId={userId}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )}
        {currentStep.id === 'storyboard' && (
          <Step6ReviewStoryboard
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )}
        {currentStep.id === 'content' && (
          <Step7GenerateContent
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            prevStep={prevStep}
          />
        )}
      </div>
    </div>
  )
}
