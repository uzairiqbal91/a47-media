'use client'

import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Eye, Plus, CheckCircle2, Circle } from 'lucide-react'
import { useAdHocCreateHref } from '@/components/dashboard/AdHocCreateProvider'

interface OnboardingChecklistProps {
  hasLens: boolean
  hasCompletedRun: boolean
}

export function OnboardingChecklist({ hasLens, hasCompletedRun }: OnboardingChecklistProps) {
  const completedCount = (hasLens ? 1 : 0) + (hasCompletedRun ? 1 : 0)
  // Staff land in the agentic home; non-staff fall back to /dashboard (#370 retired the wizard).
  const createHref = useAdHocCreateHref('/dashboard')

  // Don't render if everything is complete
  if (hasLens && hasCompletedRun) return null

  const tasks = [
    {
      title: 'Create your House Lens',
      description: 'Define your brand voice and editorial perspective to guide AI content generation.',
      completed: hasLens,
      href: '/dashboard/lens',
      cta: 'Create Lens',
      icon: Eye,
    },
    {
      title: 'Generate your first content',
      description: 'Pick an article, choose a format, and let AI craft content in your voice.',
      completed: hasCompletedRun,
      href: createHref,
      cta: 'Create Content',
      icon: Plus,
    },
  ]

  return (
    <div className="rounded-lg border border-primary/20 bg-primary/5 p-5">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-base font-display font-semibold text-foreground">
          Get Started
        </h3>
        <span className="text-xs font-sans font-medium text-muted-foreground">
          {completedCount} of 2 complete
        </span>
      </div>

      {/* Progress bar */}
      <div className="h-1.5 bg-muted rounded-full mb-5 overflow-hidden">
        <div
          className="h-full bg-primary rounded-full transition-all duration-500"
          style={{ width: `${(completedCount / 2) * 100}%` }}
        />
      </div>

      <div className="space-y-3">
        {tasks.map((task) => (
          <div
            key={task.title}
            className="flex items-start gap-3"
          >
            {task.completed ? (
              <CheckCircle2 className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
            ) : (
              <Circle className="w-5 h-5 text-muted-foreground flex-shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0">
              <p className={`text-sm font-semibold ${task.completed ? 'text-muted-foreground line-through' : 'text-foreground'}`}>
                {task.title}
              </p>
              {!task.completed && (
                <>
                  <p className="text-xs text-muted-foreground mt-0.5 mb-2">
                    {task.description}
                  </p>
                  <Link href={task.href}>
                    <Button size="sm" variant="default">
                      <task.icon className="w-3.5 h-3.5" />
                      {task.cta}
                    </Button>
                  </Link>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
