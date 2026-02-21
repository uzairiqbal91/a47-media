'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, AlertCircle } from 'lucide-react'
import { ScheduleAutomationWizard } from '@/components/automations/ScheduleAutomationWizard'

export default function AutomationWizardPage() {
  const router = useRouter()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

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
          Set up automated content generation with your House Lens
        </p>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="mb-6 p-4 rounded-lg border border-destructive/20 bg-destructive/5 text-destructive">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <p className="text-sm font-medium">{error}</p>
          </div>
        </div>
      )}

      <ScheduleAutomationWizard
        onComplete={async (data) => {
          if (saving) return
          setSaving(true)
          setError(null)
          try {
            const res = await fetch('/api/automations', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                name: data.name,
                schedule_type: data.schedule_type,
                schedule_time: data.schedule_time + ':00',
                timezone: data.timezone,
                schedule_days: data.schedule_type === 'weekly' ? data.schedule_days : null,
                format_spec_id: data.format_spec_id,
                lens_id: data.lens_id,
                selection_criteria: {
                  categories: data.categories.length > 0 ? data.categories : undefined,
                  keywords: data.keywords.length > 0 ? data.keywords : undefined,
                },
              }),
            })

            if (!res.ok) {
              const err = await res.json().catch(() => ({}))
              setError(err.error || 'Failed to create automation')
              setSaving(false)
              return
            }

            router.push('/dashboard/automations')
          } catch {
            setError('Network error. Please try again.')
            setSaving(false)
          }
        }}
        onCancel={() => router.push('/dashboard/automations')}
      />
    </div>
  )
}
