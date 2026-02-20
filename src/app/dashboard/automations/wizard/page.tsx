'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { ScheduleAutomationWizard } from '@/components/automations/ScheduleAutomationWizard'

export default function AutomationWizardPage() {
  const router = useRouter()
  const [saving, setSaving] = useState(false)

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
        onComplete={async (data) => {
          if (saving) return
          setSaving(true)
          try {
            // Map wizard data to API schema
            const scheduleType = data.schedule.recurrence === 'daily' ? 'daily' : 'daily'
            const name = `${data.schedule.recurrence} automation — ${data.outputFormats.join(', ')}`

            const res = await fetch('/api/automations', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                name,
                schedule_type: scheduleType,
                schedule_time: data.schedule.time || '09:00',
                timezone: data.schedule.timezone || 'UTC',
                selection_criteria: {
                  recurrence: data.schedule.recurrence,
                  days_of_week: data.schedule.daysOfWeek,
                  start_date: data.schedule.startDate,
                  run_forever: data.schedule.runForever,
                  end_date: data.schedule.endDate,
                  output_formats: data.outputFormats,
                  topics: [...data.topics, ...data.customTopics],
                  notification_mode: data.notificationMode,
                  platforms: data.platforms,
                },
              }),
            })

            if (!res.ok) {
              const err = await res.json().catch(() => ({}))
              console.error('Failed to create automation:', err.error || res.statusText)
            }

            router.push('/dashboard/automations')
          } catch (err) {
            console.error('Failed to create automation:', err)
            setSaving(false)
          }
        }}
        onCancel={() => router.push('/dashboard/automations')}
      />
    </div>
  )
}
