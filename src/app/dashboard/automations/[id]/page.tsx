'use client'

import { useState, useEffect, use } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { AutomationForm } from '@/components/automations/AutomationForm'
import type { FormatSpec, AutomationWithRelations } from '@/types/database'

export default function EditAutomationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const [automation, setAutomation] = useState<AutomationWithRelations | null>(null)
  const [formatSpecs, setFormatSpecs] = useState<FormatSpec[]>([])
  const [lenses, setLenses] = useState<Array<{ id: string; name: string }>>([])
  const [categories, setCategories] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const fetchData = async () => {
      try {
        const supabase = createClient()

        // Fetch automation
        const automationResponse = await fetch(`/api/automations/${id}`)
        const automationData = await automationResponse.json()

        if (!automationResponse.ok) {
          throw new Error(automationData.error || 'Failed to fetch automation')
        }

        setAutomation(automationData.automation)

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
  }, [id])

  const handleSubmit = async (data: any) => {
    try {
      const response = await fetch(`/api/automations/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })

      const result = await response.json()

      if (!response.ok) {
        throw new Error(result.error || 'Failed to update automation')
      }

      router.push('/dashboard/automations')
    } catch (err: any) {
      throw err
    }
  }

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
        </div>
      </div>
    )
  }

  if (error || !automation) {
    return (
      <div className="max-w-3xl mx-auto">
        <div className="bg-red-50 border border-red-200 rounded-xl p-6 text-center">
          <p className="text-red-800">{error || 'Automation not found'}</p>
          <Link
            href="/dashboard/automations"
            className="inline-block mt-4 text-primary hover:underline"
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
          href="/dashboard/automations"
          className="inline-flex items-center text-sm text-muted-foreground hover:text-primary mb-4"
        >
          <svg className="w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Automations
        </Link>
        <h1 className="text-3xl font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif] mb-2">Edit Automation</h1>
        <p className="text-muted-foreground">
          Update your automation settings
        </p>
      </div>

      <AutomationForm
        automation={{
          name: automation.name,
          schedule_type: automation.schedule_type,
          schedule_time: automation.schedule_time || undefined,
          timezone: automation.timezone,
          selection_criteria: automation.selection_criteria,
          format_spec_id: automation.format_spec_id,
          lens_id: automation.lens_id,
        }}
        formatSpecs={formatSpecs}
        lenses={lenses}
        categories={categories}
        onSubmit={handleSubmit}
        onCancel={() => router.push('/dashboard/automations')}
      />
    </div>
  )
}
