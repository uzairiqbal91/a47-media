'use client'

import { useState, useMemo, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { WizardAccordion } from '@/components/ui/wizard-accordion'
import { DynamicHub } from './DynamicHub'
import { Step1SelectArticle } from './Step1SelectArticle'
import { Step2SelectLens } from './Step2SelectLens'
import { Step3SelectFormat } from './Step3SelectFormat'
import { Step4GenerateAngles } from './Step4GenerateAngles'
import { Step6ReviewStoryboard } from './Step6ReviewStoryboard'
import { Step7GenerateContent } from './Step7GenerateContent'
import type {
  WizardArticle,
  WizardLens,
  WizardFormatSpec,
  WizardAngle,
  WizardStoryboard,
  WizardContent,
} from '@/types/wizard'

interface ContentWizardProps {
  userId: string
  lenses: WizardLens[]
  formats: WizardFormatSpec[]
  preselectedArticle?: WizardArticle
  preselectedLens?: WizardLens
  autoOpenSearch?: boolean
  videoTypes?: any[]
}

export interface WizardData {
  article: WizardArticle | null
  lens: WizardLens | null
  format: WizardFormatSpec | null
  angles: WizardAngle[] | null
  selectedAngle: number | null
  storyboard: WizardStoryboard | null
  content: WizardContent | null
  runId: string | null
  generatedImages: string[] | null
  videoType: any | null
}

interface StepDef {
  id: string
  title: string
  description: string
}

// Step order: source → format → lens → angles → storyboard → content
const ALL_STEPS: StepDef[] = [
  { id: 'article', title: 'Select Source', description: 'Choose news to transform' },
  { id: 'format', title: 'Select Format', description: 'Choose output format' },
  { id: 'lens', title: 'House Lens', description: 'Apply your brand voice' },
  { id: 'angles', title: 'Story Angle', description: 'Pick story perspective' },
  { id: 'storyboard', title: 'Storyboard', description: 'Preview outline' },
  { id: 'content', title: 'Generate', description: 'Create final output' },
]

// Text formats skip the storyboard step (angle → content directly)
function isTextFormat(format: WizardFormatSpec | null): boolean {
  return (format?.format || '').toLowerCase() === 'text'
}

export function ContentWizard({
  userId,
  lenses,
  formats,
  preselectedArticle,
  preselectedLens,
  autoOpenSearch,
  videoTypes = [],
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
    videoType: null,
  })

  // Compute active steps based on selected format
  const steps = useMemo(() => {
    if (isTextFormat(wizardData.format)) {
      return ALL_STEPS.filter(s => s.id !== 'storyboard')
    }
    return ALL_STEPS
  }, [wizardData.format])

  const currentStep = steps[currentStepIndex]

  const updateWizardData = useCallback((updates: Partial<WizardData>) => {
    setWizardData(prev => ({ ...prev, ...updates }))
  }, [])

  const goToStepIndex = useCallback((index: number) => {
    if (index >= 0 && index < steps.length) {
      setCurrentStepIndex(index)
    }
  }, [steps.length])

  const nextStep = useCallback(() => {
    if (currentStepIndex < steps.length - 1) {
      const next = currentStepIndex + 1
      setCurrentStepIndex(next)
      setMaxStepReached(prev => Math.max(prev, next))
    }
  }, [currentStepIndex, steps.length])

  const prevStep = useCallback(() => {
    if (currentStepIndex > 0) {
      setCurrentStepIndex(currentStepIndex - 1)
    }
  }, [currentStepIndex])

  const handleCancel = useCallback(() => {
    router.push('/dashboard')
  }, [router])

  const renderStepContent = useCallback((stepId: string) => {
    switch (stepId) {
      case 'article':
        return (
          <Step1SelectArticle
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            userId={userId}
            nextStep={nextStep}
            onCancel={handleCancel}
            autoOpenSearch={autoOpenSearch}
          />
        )
      case 'format':
        return (
          <Step3SelectFormat
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            userId={userId}
            formats={formats}
            videoTypes={videoTypes}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )
      case 'lens':
        return (
          <Step2SelectLens
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            userId={userId}
            lenses={lenses}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )
      case 'angles':
        return (
          <Step4GenerateAngles
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            userId={userId}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )
      case 'storyboard':
        return (
          <Step6ReviewStoryboard
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            nextStep={nextStep}
            prevStep={prevStep}
          />
        )
      case 'content':
        return (
          <Step7GenerateContent
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            prevStep={prevStep}
          />
        )
      default:
        return null
    }
  }, [wizardData, updateWizardData, userId, formats, lenses, nextStep, prevStep, handleCancel, autoOpenSearch])

  return (
    <div className="w-full flex flex-col overflow-hidden bg-background" style={{ height: 'calc(100vh - 4rem)' }}>
      {/* Sub-header */}
      <div className="h-14 border-b border-border flex items-center justify-between px-6 flex-shrink-0 bg-background">
        <button
          onClick={handleCancel}
          className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          <span className="font-['Montserrat',sans-serif] font-medium">Back</span>
        </button>
        <h1 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground">
          Content Creation Wizard
        </h1>
        <span className="text-xs font-['Montserrat',sans-serif] font-semibold bg-muted px-3 py-1.5 rounded-full text-muted-foreground">
          Step {currentStepIndex + 1} of {steps.length}
        </span>
      </div>

      {/* Two-panel layout */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Panel — Accordion */}
        <div className="w-full md:w-[50%] border-r border-border overflow-y-auto">
          <WizardAccordion
            steps={steps}
            currentStepIndex={currentStepIndex}
            maxStepReached={maxStepReached}
            onStepClick={goToStepIndex}
            renderContent={renderStepContent}
          />
        </div>

        {/* Right Panel — Dynamic Hub */}
        <div className="hidden md:flex md:w-[50%] bg-[#F9FAFB] overflow-y-auto">
          <DynamicHub currentStepId={currentStep.id} wizardData={wizardData} />
        </div>
      </div>
    </div>
  )
}
