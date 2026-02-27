'use client'

import { useRef } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import { Check, ChevronDown } from 'lucide-react'
import { accordionTransition } from '@/lib/animations'

export interface WizardStep {
  id: string
  title: string
  description: string
}

interface WizardAccordionProps {
  steps: WizardStep[]
  currentStepIndex: number
  maxStepReached: number
  selectionSummaries?: Record<string, string>
  onStepClick: (index: number) => void
  renderContent: (stepId: string) => React.ReactNode
  /** Step IDs that should stay mounted (hidden) when navigated away from */
  keepAliveStepIds?: string[]
}

export function WizardAccordion({
  steps,
  currentStepIndex,
  maxStepReached,
  selectionSummaries = {},
  onStepClick,
  renderContent,
  keepAliveStepIds = [],
}: WizardAccordionProps) {
  // Track which keep-alive steps have been rendered at least once
  const renderedKeepAliveRef = useRef<Set<string>>(new Set())

  return (
    <div className="space-y-3 p-4">
      {steps.map((step, index) => {
        const isActive = index === currentStepIndex
        const isCompleted = index < maxStepReached && index !== currentStepIndex
        const isPending = index > maxStepReached
        const isClickable = index <= maxStepReached && index !== currentStepIndex
        const isKeepAlive = keepAliveStepIds.includes(step.id)

        // Track that this keep-alive step has been rendered
        if (isActive && isKeepAlive) {
          renderedKeepAliveRef.current.add(step.id)
        }
        const hasBeenRendered = renderedKeepAliveRef.current.has(step.id)

        return (
          <div
            key={step.id}
            className={`rounded-2xl border transition-all ${
              isActive
                ? 'border-primary/30 shadow-sm'
                : 'border-border'
            }`}
          >
            {/* Header */}
            <button
              onClick={() => isClickable && onStepClick(index)}
              disabled={isPending}
              className={`w-full flex items-center gap-4 px-5 py-4 transition-colors rounded-t-2xl ${
                isClickable
                  ? 'cursor-pointer hover:bg-muted/50'
                  : isPending
                  ? 'cursor-not-allowed opacity-60'
                  : ''
              }`}
            >
              {/* Step Circle */}
              <div
                className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold flex-shrink-0 transition-all ${
                  isActive
                    ? 'bg-primary text-white'
                    : isCompleted
                    ? 'bg-secondary text-white'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {isCompleted ? (
                  <Check className="w-4 h-4" />
                ) : (
                  index + 1
                )}
              </div>

              {/* Title & Description */}
              <div className="flex-1 text-left min-w-0">
                <p
                  className={`text-sm font-bold font-['Saira_Semi_Condensed',sans-serif] ${
                    isActive
                      ? 'text-foreground'
                      : isCompleted
                      ? 'text-foreground'
                      : 'text-muted-foreground'
                  }`}
                >
                  {step.title}
                </p>
                {!isActive && isCompleted && selectionSummaries[step.id] ? (
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif] truncate">
                    {selectionSummaries[step.id]}
                  </p>
                ) : !isActive ? (
                  <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
                    {step.description}
                  </p>
                ) : null}
              </div>

              {/* Chevron */}
              <ChevronDown
                className={`w-4 h-4 text-muted-foreground transition-transform ${
                  isActive ? 'rotate-180' : ''
                }`}
              />
            </button>

            {/* Expandable Content */}
            {isKeepAlive && hasBeenRendered ? (
              /* Keep-alive steps: stay mounted but hidden when inactive */
              <>
                <AnimatePresence initial={false}>
                  {isActive && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={accordionTransition}
                      className="overflow-hidden"
                    >
                      <div className="border-t border-border">
                        {/* Visible wrapper — content is always mounted below */}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                {/* Always-mounted content: visible when active, hidden when not */}
                <div className={isActive ? 'border-t border-border' : 'hidden'}>
                  {renderContent(step.id)}
                </div>
              </>
            ) : (
              /* Normal steps: mount/unmount on expand/collapse */
              <AnimatePresence initial={false}>
                {isActive && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={accordionTransition}
                    className="overflow-hidden"
                  >
                    <div className="border-t border-border">
                      {renderContent(step.id)}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            )}
          </div>
        )
      })}
    </div>
  )
}
