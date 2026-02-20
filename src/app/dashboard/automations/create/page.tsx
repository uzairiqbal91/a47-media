'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { AutomationForm } from '@/components/automations/AutomationForm'
import type { FormatSpec } from '@/types/database'

export default function CreateAutomationPage() {
  const router = useRouter()
  const [formatSpecs, setFormatSpecs] = useState<FormatSpec[]>([])
  const [lenses, setLenses] = useState<Array<{ id: string; name: string }>>([])
  const [categories, setCategories] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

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

  const handleSubmit = async (data: any) => {
    try {
      const response = await fetch('/api/automations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })

      const result = await response.json()

      if (!response.ok) {
        throw new Error(result.error || 'Failed to create automation')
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
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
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
          className="inline-flex items-center text-sm text-neutral-500 hover:text-brand mb-4"
        >
          <svg className="w-4 h-4 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Automations
        </Link>
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">Create Automation</h1>
        <p className="text-neutral-600">
          Set up a new automatic content generation workflow
        </p>
      </div>

      {error && (
        <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-red-800">
          <p className="text-sm font-medium">{error}</p>
        </div>
      )}

      <AutomationForm
        formatSpecs={formatSpecs}
        lenses={lenses}
        categories={categories}
        onSubmit={handleSubmit}
        onCancel={() => router.push('/dashboard/automations')}
      />
    </div>
  )
}
