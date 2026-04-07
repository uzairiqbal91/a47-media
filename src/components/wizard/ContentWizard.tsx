'use client'

import { useState, useMemo, useCallback, useEffect, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronLeft } from 'lucide-react'
import { WizardAccordion } from '@/components/ui/wizard-accordion'
import { panelSwap } from '@/lib/animations'
import { Step1SelectArticle } from './Step1SelectArticle'
import { Step2SelectLens } from './Step2SelectLens'
import { Step3SelectFormat } from './Step3SelectFormat'
import { Step4GenerateAngles } from './Step4GenerateAngles'
import { Step5ReviewStoryboard } from './Step5ReviewStoryboard'
import { Step6GenerateContent } from './Step6GenerateContent'
import { ChangeStepDialog } from './ChangeStepDialog'
import type {
  WizardArticle,
  WizardLens,
  WizardFormatSpec,
  WizardData,
  VideoType,
} from '@/types/wizard'
import { STEP_DOWNSTREAM_FIELDS } from '@/types/wizard'
import { shouldSkipStoryboard } from '@/lib/wizard/format-config'
import { useBackgroundJobs, selectActiveJobs } from '@/stores/background-jobs'
import { Spinner } from '@/components/ui/spinner'

interface ContentWizardProps {
  userId: string
  lenses: WizardLens[]
  formats: WizardFormatSpec[]
  preselectedArticle?: WizardArticle
  preselectedLens?: WizardLens
  autoOpenSearch?: boolean
  videoTypes?: VideoType[]
}

interface StepDef {
  id: string
  title: string
  description: string
}

// Step order: source → lens → format → angles → storyboard → content
const ALL_STEPS: StepDef[] = [
  { id: 'article', title: 'Select Source', description: 'Choose news to transform' },
  { id: 'lens', title: 'House Lens', description: 'Apply your brand voice' },
  { id: 'format', title: 'Select Format', description: 'Choose output format' },
  { id: 'angles', title: 'Story Angle', description: 'Pick story perspective' },
  { id: 'storyboard', title: 'Storyboard', description: 'Preview outline' },
  { id: 'content', title: 'Generate', description: 'Create final output' },
]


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
  const activeJobs = useBackgroundJobs(selectActiveJobs)
  const [currentStepIndex, setCurrentStepIndex] = useState(0)
  const [maxStepReached, setMaxStepReached] = useState(0)

  // Track social post flow — hides all other steps
  const [isSocialFlow, setIsSocialFlow] = useState(false)

  // Track which steps are currently generating (lifted from step components)
  const [generatingSteps, setGeneratingSteps] = useState<Set<string>>(new Set())
  const isAnyGenerating = generatingSteps.size > 0

  const handleGenerationStateChange = useCallback((stepId: string, generating: boolean) => {
    setGeneratingSteps(prev => {
      const next = new Set(prev)
      if (generating) next.add(stepId)
      else next.delete(stepId)
      return next
    })
  }, [])
  const [wizardData, setWizardData] = useState<WizardData>({
    article: preselectedArticle || null,
    additionalArticles: null,
    lens: preselectedLens || null,
    format: null,
    angles: null,
    selectedAngle: null,
    storyboard: null,
    content: null,
    runId: null,
    generatedImages: null,
    videoType: null,
    presenterConfig: null,
    articleDiscoveryStatus: null,
    slideTemplateAssignments: null,
    socialPostConfig: null,
    socialPostVariations: null,
  })

  // Right panel state
  const [rightPanelContent, setRightPanelContent] = useState<ReactNode>(null)
  const [rightPanelKey, setRightPanelKey] = useState<string>('')

  const updateRightPanel = useCallback((content: ReactNode, key: string) => {
    setRightPanelContent(content)
    setRightPanelKey(key)
  }, [])

  // Compute active steps based on selected format (or social flow)
  const steps = useMemo(() => {
    if (isSocialFlow) {
      return ALL_STEPS.filter(s => s.id === 'article')
    }
    if (shouldSkipStoryboard(wizardData.format?.format)) {
      return ALL_STEPS.filter(s => s.id !== 'storyboard')
    }
    return ALL_STEPS
  }, [wizardData.format, isSocialFlow])

  const currentStep = steps[currentStepIndex]

  const updateWizardData = useCallback((updates: Partial<WizardData>) => {
    setWizardData(prev => ({ ...prev, ...updates }))
  }, [])

  // Warn before losing in-progress wizard state
  useEffect(() => {
    const hasProgress = wizardData.runId || wizardData.article
    if (!hasProgress) return

    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [wizardData.runId, wizardData.article])

  // Compute selection summaries for completed steps
  const selectionSummaries = useMemo(() => {
    const summaries: Record<string, string> = {}
    if (wizardData.article) {
      summaries.article = wizardData.article.title
    }
    if (wizardData.lens) {
      summaries.lens = wizardData.lens.name
    }
    if (wizardData.format) {
      summaries.format = wizardData.format.spec_name
    }
    if (wizardData.selectedAngle != null && wizardData.angles?.[wizardData.selectedAngle]) {
      const angle = wizardData.angles[wizardData.selectedAngle]
      summaries.angles = angle.angle_title || angle.title || 'Selected'
    }
    if (wizardData.storyboard) {
      summaries.storyboard = 'Approved'
    }
    if (wizardData.content) {
      summaries.content = 'Generated'
    }
    return summaries
  }, [wizardData])

  // Step header click: all navigation is read-only browse — never clears downstream state.
  // The Change button (per step) is the sole mechanism for intentional restarts.
  const handleStepClick = useCallback((targetIndex: number) => {
    if (targetIndex < 0 || targetIndex >= steps.length) return
    if (targetIndex === currentStepIndex) return
    if (targetIndex > maxStepReached) return  // can't jump past progress
    setCurrentStepIndex(targetIndex)
  }, [steps.length, currentStepIndex, maxStepReached])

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

  // Change dialog state
  const [changeDialog, setChangeDialog] = useState<{ stepId: string } | null>(null)

  const handleChangeClick = useCallback((stepId: string) => {
    setChangeDialog({ stepId })
  }, [])

  const handleChangeConfirm = useCallback(() => {
    if (!changeDialog) return
    const targetIndex = steps.findIndex(s => s.id === changeDialog.stepId)
    if (targetIndex === -1) return

    // Clear all downstream wizard data
    const fieldsToNull = STEP_DOWNSTREAM_FIELDS[changeDialog.stepId] ?? []
    if (fieldsToNull.length > 0) {
      const cleared = Object.fromEntries(fieldsToNull.map(f => [f, null])) as Partial<WizardData>
      setWizardData(prev => ({ ...prev, ...cleared }))
    }

    // Navigate to the changed step and reset max progress to that step
    setCurrentStepIndex(targetIndex)
    setMaxStepReached(targetIndex)
    setChangeDialog(null)
  }, [changeDialog, steps])

  const handleCancel = useCallback(() => {
    router.push('/dashboard')
  }, [router])

  // Clear right panel content on step change to prevent stale content flash
  useEffect(() => {
    setRightPanelContent(null)
    setRightPanelKey(`step-${currentStepIndex}-empty`)
  }, [currentStepIndex])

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
            onRightPanelUpdate={updateRightPanel}
            isActive={currentStep?.id === 'article'}
            onSocialFlowChange={setIsSocialFlow}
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
            onRightPanelUpdate={updateRightPanel}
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
            onRightPanelUpdate={updateRightPanel}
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
            onRightPanelUpdate={updateRightPanel}
            isActive={currentStep?.id === 'angles'}
            onGenerationStateChange={(generating) => handleGenerationStateChange('angles', generating)}
          />
        )
      case 'storyboard':
        return (
          <Step5ReviewStoryboard
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            nextStep={nextStep}
            prevStep={prevStep}
            onRightPanelUpdate={updateRightPanel}
            isActive={currentStep?.id === 'storyboard'}
            onGenerationStateChange={(generating) => handleGenerationStateChange('storyboard', generating)}
          />
        )
      case 'content':
        return (
          <Step6GenerateContent
            wizardData={wizardData}
            updateWizardData={updateWizardData}
            onRightPanelUpdate={updateRightPanel}
            isActive={currentStep?.id === 'content'}
            onGenerationStateChange={(generating) => handleGenerationStateChange('content', generating)}
          />
        )
      default:
        return null
    }
  }, [wizardData, updateWizardData, userId, formats, lenses, nextStep, prevStep, handleCancel, autoOpenSearch, updateRightPanel, currentStep, handleGenerationStateChange])

  return (
    <div className="w-full flex flex-col overflow-hidden bg-background" style={{ height: 'calc(100vh - 4rem)' }}>
      {/* Sub-header */}
      <div className="h-14 border-b border-border flex items-center justify-between px-6 flex-shrink-0 bg-background">
        <button
          onClick={handleCancel}
          className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          <span className="font-sans font-medium">Back</span>
        </button>
        <h1 className="text-lg font-display font-bold text-foreground">
          Content Creation Wizard
        </h1>
        <div className="flex items-center gap-3">
          {activeJobs.length > 0 && (
            <span className="flex items-center gap-1.5 text-xs font-sans font-semibold bg-primary/10 text-primary px-3 py-1.5 rounded-full">
              <Spinner className="w-3 h-3" />
              Generating {activeJobs[0].formatName}...
            </span>
          )}
          <span className="text-xs font-sans font-semibold bg-muted px-3 py-1.5 rounded-full text-muted-foreground">
            {isSocialFlow ? 'Social Post' : `Step ${currentStepIndex + 1} of ${steps.length}`}
          </span>
        </div>
      </div>

      {/* Two-panel layout: stacked on mobile, side-by-side on md+ */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* Left Panel — Accordion */}
        <div className="w-full md:w-[40%] border-b md:border-b-0 md:border-r border-border overflow-y-auto">
          <WizardAccordion
            steps={steps}
            currentStepIndex={currentStepIndex}
            maxStepReached={maxStepReached}
            onStepClick={handleStepClick}
            selectionSummaries={selectionSummaries}
            renderContent={renderStepContent}
            keepAliveStepIds={['article', 'angles', 'storyboard', 'content']}
            onChangeClick={handleChangeClick}
            isAnyGenerating={isAnyGenerating}
            changeableStepIds={['article', 'lens', 'format', 'angles', 'storyboard']}
          />
        </div>

        {/* Right Panel — below accordion on mobile, side panel on md+ */}
        <div className="flex w-full md:w-[60%] bg-muted/50 overflow-y-auto min-h-[200px] md:min-h-0">
          <AnimatePresence mode="wait">
            {rightPanelContent && (
              <motion.div
                key={rightPanelKey}
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={panelSwap}
                className="w-full"
              >
                {rightPanelContent}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Change Step confirmation dialog */}
      {changeDialog && (() => {
        const targetIndex = steps.findIndex(s => s.id === changeDialog.stepId)
        const targetStep = steps[targetIndex]
        const downstreamTitles = targetIndex >= 0
          ? steps
              .slice(targetIndex + 1)
              .filter(s => selectionSummaries[s.id])
              .map(s => s.title)
          : []
        return (
          <ChangeStepDialog
            stepTitle={targetStep?.title ?? ''}
            downstreamStepTitles={downstreamTitles}
            onConfirm={handleChangeConfirm}
            onCancel={() => setChangeDialog(null)}
          />
        )
      })()}
    </div>
  )
}
