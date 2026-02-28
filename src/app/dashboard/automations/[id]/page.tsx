'use client'

import { useState, useEffect, useCallback } from 'react'
import { useRouter, useSearchParams, useParams } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { AutomationForm } from '@/components/automations/AutomationForm'
import { AutomationRunList } from '@/components/automations/AutomationRunList'
import { AutomationActivityLog } from '@/components/automations/AutomationActivityLog'
import type { FormatSpec, AutomationWithRelations } from '@/types/database'

export default function AutomationDetailPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const searchParams = useSearchParams()
  const initialTab = searchParams.get('tab') === 'settings' ? 'settings' : 'runs'
  const [activeTab, setActiveTab] = useState<'runs' | 'settings'>(initialTab)
  const [automation, setAutomation] = useState<AutomationWithRelations | null>(null)
  const [formatSpecs, setFormatSpecs] = useState<FormatSpec[]>([])
  const [lenses, setLenses] = useState<Array<{ id: string; name: string }>>([])
  const [categories, setCategories] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Runs state
  const [runs, setRuns] = useState<any[]>([])
  const [activityLog, setActivityLog] = useState<any[]>([])
  const [totalRuns, setTotalRuns] = useState(0)
  const [runsPage, setRunsPage] = useState(0)
  const [runsLoading, setRunsLoading] = useState(false)

  // Fetch automation data + settings data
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
  }, [id])

  // Fetch runs
  const fetchRuns = useCallback(async (page: number, append: boolean = false) => {
    setRunsLoading(true)
    try {
      const response = await fetch(`/api/automations/${id}/runs?page=${page}`)
      const data = await response.json()

      if (!response.ok) {
        console.error('Failed to fetch runs:', data.error)
        return
      }

      if (append) {
        setRuns(prev => [...prev, ...data.runs])
      } else {
        setRuns(data.runs)
      }
      setActivityLog(data.activity_log || [])
      setTotalRuns(data.total_runs)
    } catch (err) {
      console.error('Error fetching runs:', err)
    } finally {
      setRunsLoading(false)
    }
  }, [id])

  // Initial runs fetch
  useEffect(() => {
    fetchRuns(0)
  }, [fetchRuns])

  const handleLoadMore = () => {
    const nextPage = runsPage + 1
    setRunsPage(nextPage)
    fetchRuns(nextPage, true)
  }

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
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary"></div>
        </div>
      </div>
    )
  }

  if (error || !automation) {
    return (
      <div className="max-w-5xl mx-auto">
        <div className="p-6 rounded-lg border border-destructive/20 bg-destructive/5 text-center">
          <p className="text-sm text-destructive">{error || 'Automation not found'}</p>
          <Link
            href="/dashboard/automations"
            className="inline-block mt-4 text-primary hover:underline text-sm"
          >
            Back to Automations
          </Link>
        </div>
      </div>
    )
  }

  const isActive = automation.status === 'active'

  return (
    <div className="max-w-5xl mx-auto">
      {/* Header */}
      <div className="mb-6">
        <Link
          href="/dashboard/automations"
          className="inline-flex items-center text-sm text-muted-foreground hover:text-primary mb-4 gap-1"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Automations
        </Link>
        <div className="flex items-center gap-3">
          <div className={`w-3 h-3 rounded-full ${isActive ? 'bg-primary' : 'bg-muted-foreground/30'}`} />
          <h1 className="text-3xl font-bold text-foreground font-['Saira_Semi_Condensed',sans-serif]">{automation.name}</h1>
          <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
            isActive ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
          }`}>
            {isActive ? 'Active' : 'Paused'}
          </span>
        </div>
        <p className="text-muted-foreground mt-1">
          {automation.format_specs?.spec_name || 'Unknown Format'} &middot; {
            automation.schedule_type === 'hourly'
              ? 'Every hour'
              : automation.schedule_time
                ? `Daily at ${(() => {
                    const [hours, minutes] = automation.schedule_time.split(':')
                    const hour = parseInt(hours)
                    const ampm = hour >= 12 ? 'PM' : 'AM'
                    const displayHour = hour % 12 || 12
                    return `${displayHour}:${minutes} ${ampm}`
                  })()}`
                : 'Daily'
          }
        </p>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 border-b border-border">
        <button
          onClick={() => setActiveTab('runs')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'runs'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Runs
          {totalRuns > 0 && (
            <span className="ml-2 px-2 py-0.5 text-xs rounded-full bg-muted text-muted-foreground">
              {totalRuns}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab('settings')}
          className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors ${
            activeTab === 'settings'
              ? 'border-primary text-primary'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          Settings
        </button>
      </div>

      {/* Tab Content */}
      {activeTab === 'runs' && (
        <div>
          {runsLoading && runs.length === 0 ? (
            <div className="flex items-center justify-center h-32">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
            </div>
          ) : (
            <>
              <AutomationRunList
                runs={runs}
                totalRuns={totalRuns}
                onLoadMore={handleLoadMore}
                hasMore={runs.length < totalRuns}
              />
              <AutomationActivityLog entries={activityLog} />
            </>
          )}
        </div>
      )}

      {activeTab === 'settings' && (
        <div className="max-w-3xl">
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
      )}
    </div>
  )
}
