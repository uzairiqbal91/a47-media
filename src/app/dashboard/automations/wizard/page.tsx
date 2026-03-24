'use client'

import { useState, useEffect } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, AlertCircle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { ScheduleAutomationWizard } from '@/components/automations/ScheduleAutomationWizard'
import type { FormatSpec } from '@/types/database'

export default function AutomationWizardPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const workspaceId = searchParams.get('workspace_id')
  const backUrl = workspaceId ? `/w/${workspaceId}/automations` : '/dashboard/automations'
  const [formatSpecs, setFormatSpecs] = useState<FormatSpec[]>([])
  const [lenses, setLenses] = useState<Array<{ id: string; name: string }>>([])
  const [categories, setCategories] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const fetchData = async () => {
      try {
        const supabase = createClient()

        // Fetch format specs
        const { data: specs } = await supabase
          .from('format_specs')
          .select('*')
          .eq('is_active', true)
          .order('format')

        setFormatSpecs(specs || [])

        // Fetch user's definitive lenses
        const { data: { user } } = await supabase.auth.getUser()
        if (user) {
          const { data: lensData } = await supabase
            .from('lenses')
            .select('id, name, lens_versions!inner(id)')
            .eq('publisher_id', user.id)
            .is('archived_at', null)
            .eq('lens_versions.is_current', true)
            .eq('lens_versions.is_definitive', true)
          setLenses(lensData?.map(l => ({ id: l.id, name: l.name })) || [])
        }

        // Fetch unique categories from news
        const { data: news } = await supabase
          .from('news')
          .select('category')

        const uniqueCategories = Array.from(new Set(news?.map(n => n.category).filter(Boolean) as string[]))
        setCategories(uniqueCategories.sort())
      } catch (err: any) {
        setError(err.message)
      } finally {
        setLoading(false)
      }
    }

    fetchData()
  }, [])

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="max-w-3xl mx-auto">
        <div className="p-6 rounded-lg border border-destructive/20 bg-destructive/5 text-center">
          <AlertCircle className="w-6 h-6 text-destructive mx-auto mb-2" />
          <p className="text-sm text-destructive">{error}</p>
          <Link
            href={backUrl}
            className="inline-block mt-4 text-primary hover:underline text-sm"
          >
            Back to Automations
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-3xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <Link
          href={backUrl}
          className="inline-flex items-center text-sm text-muted-foreground hover:text-primary mb-4 gap-1"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Automations
        </Link>
        <h1 className="text-3xl lg:text-4xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-2">
          Create Automation
        </h1>
        <p className="text-sm text-muted-foreground">
          Set up automated content generation with your House Lens
        </p>
      </div>

      {/* Error Banner */}
      {saving && error && (
        <div className="mb-6 p-4 rounded-lg border border-destructive/20 bg-destructive/5 text-destructive">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <p className="text-sm font-medium">{error}</p>
          </div>
        </div>
      )}

      <ScheduleAutomationWizard
        formatSpecs={formatSpecs}
        lenses={lenses}
        categories={categories}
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
                schedule_time: data.schedule_time ? data.schedule_time + ':00' : null,
                timezone: data.timezone,
                schedule_days: data.schedule_type === 'weekly' ? data.schedule_days : null,
                format_spec_id: data.format_spec_id,
                lens_id: data.lens_id,
                client_workspace_id: workspaceId || undefined,
                selection_criteria: {
                  categories: data.categories.length > 0 ? data.categories : undefined,
                  topic_description: data.topic_description?.trim() || undefined,
                },
              }),
            })

            if (!res.ok) {
              const err = await res.json().catch(() => ({}))
              setError(err.error || 'Failed to create automation')
              setSaving(false)
              return
            }

            router.push(backUrl)
          } catch {
            setError('Network error. Please try again.')
            setSaving(false)
          }
        }}
        onCancel={() => router.push(backUrl)}
      />
    </div>
  )
}
