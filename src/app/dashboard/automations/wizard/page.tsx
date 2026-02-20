'use client'

import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { ScheduleAutomationWizard } from '@/components/automations/ScheduleAutomationWizard'

export default function AutomationWizardPage() {
  const router = useRouter()

  return (
    <div className="max-w-3xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <Link
          href="/dashboard/automations"
          className="inline-flex items-center text-sm text-muted-foreground hover:text-primary mb-4 gap-1"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Automations
        </Link>
        <h1 className="text-3xl lg:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-2">
          Schedule & Automate
        </h1>
        <p className="text-sm text-muted-foreground">
          Set up a scheduled automation with platform distribution
        </p>
      </div>

      <ScheduleAutomationWizard
        onComplete={(data) => {
          console.log('Automation created:', data)
          router.push('/dashboard/automations')
        }}
        onCancel={() => router.push('/dashboard/automations')}
      />
    </div>
  )
}
