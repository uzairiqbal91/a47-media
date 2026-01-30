'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Step1SelectArticle } from './Step1SelectArticle'
import { Step2SelectLens } from './Step2SelectLens'
import { Step3SelectFormat } from './Step3SelectFormat'
import { Step4GenerateAngles } from './Step4GenerateAngles'
import { Step5SelectStyle } from './Step5SelectStyle'
import { Step6ReviewStoryboard } from './Step6ReviewStoryboard'
import { Step7GenerateContent } from './Step7GenerateContent'

interface ContentWizardProps {
  userId: string
  lenses: any[]
  formats: any[]
  preselectedArticle?: any
  preselectedLens?: any
}

export interface WizardData {
  article: any | null
  lens: any | null
  format: any | null
  angles: any[] | null
  selectedAngle: number | null
  styles: any[] | null
  selectedStyle: number | null
  storyboard: any | null
  content: any | null
  runId: string | null
  generatedImages: string[] | null // Blob URLs from n8n webhook
}

const STEPS = [
  { number: 1, title: 'Select Article', description: 'Choose news to transform' },
  { number: 2, title: 'Select Lens', description: 'Apply your brand voice' },
  { number: 3, title: 'Select Format', description: 'Choose output format' },
  { number: 4, title: 'Generate Angles', description: 'Pick story angle' },
  { number: 5, title: 'Select Style', description: 'Choose narrative style' },
  { number: 6, title: 'Review Storyboard', description: 'Preview outline' },
  { number: 7, title: 'Generate Content', description: 'Create final output' },
]

export function ContentWizard({
  userId,
  lenses,
  formats,
  preselectedArticle,
  preselectedLens
}: ContentWizardProps) {
  const router = useRouter()
  const [currentStep, setCurrentStep] = useState(1)
  const [wizardData, setWizardData] = useState<WizardData>({
    article: preselectedArticle || null,
    lens: preselectedLens || null,
    format: null,
    angles: null,
    selectedAngle: null,
    styles: null,
    selectedStyle: null,
    storyboard: null,
    content: null,
    runId: null,
    generatedImages: null,
  })

  const updateWizardData = (updates: Partial<WizardData>) => {
    setWizardData(prev => ({ ...prev, ...updates }))
  }

  const goToStep = (step: number) => {
    setCurrentStep(step)
  }

  const nextStep = () => {
    if (currentStep < STEPS.length) {
      setCurrentStep(currentStep + 1)
    }
  }

  const prevStep = () => {
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1)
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
          {STEPS.map((step, index) => (
            <div key={step.number} className="flex items-center flex-1">
              {/* Step Circle */}
              <button
                onClick={() => step.number < currentStep && goToStep(step.number)}
                disabled={step.number > currentStep}
                className={`
                  w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm transition-all
                  ${step.number === currentStep
                    ? 'bg-brand text-white scale-110 shadow-lg'
                    : step.number < currentStep
                    ? 'bg-emerald-500 text-white hover:scale-105 cursor-pointer'
                    : 'bg-neutral-200 text-neutral-500 cursor-not-allowed'
                  }
                `}
              >
                {step.number < currentStep ? (
                  <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                ) : (
                  step.number
                )}
              </button>

              {/* Connector Line */}
              {index < STEPS.length - 1 && (
                <div className={`
                  flex-1 h-1 mx-2 transition-all
                  ${step.number < currentStep ? 'bg-emerald-500' : 'bg-neutral-200'}
                `} />
              )}
            </div>
          ))}
        </div>

        {/* Current Step Info */}
        <div className="text-center">
          <p className="text-sm font-semibold text-brand mb-1">
            Step {currentStep} of {STEPS.length}
          </p>
          <h2 className="text-xl font-bold text-neutral-900 mb-1">
            {STEPS[currentStep - 1].title}
          </h2>
          <p className="text-sm text-neutral-600">
            {STEPS[currentStep - 1].description}
          </p>
        </div>
      </div>

      {/* Step Content */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 overflow-hidden">
        {currentStep === 1 && (
          <Step1SelectArticle
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            nextStep={nextStep}
            onCancel={handleCancel}
          />
        )}
        {currentStep === 2 && (
          <Step2SelectLens
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            lenses={lenses}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )}
        {currentStep === 3 && (
          <Step3SelectFormat
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            userId={userId}
            formats={formats}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )}
        {currentStep === 4 && (
          <Step4GenerateAngles
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            userId={userId}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )}
        {currentStep === 5 && (
          <Step5SelectStyle
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )}
        {currentStep === 6 && (
          <Step6ReviewStoryboard
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )}
        {currentStep === 7 && (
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
