'use client'

import { useState, useEffect, use } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import { AutomationForm } from '@/components/automations/AutomationForm'
import { Badge } from '@/components/ui/badge'
import type { FormatSpec, AutomationWithRelations } from '@/types/database'
import { Clock, ExternalLink } from 'lucide-react'

interface RunRecord {
  id: string
  created_at: string
  status: string
  news: { title: string } | null
  format_specs: { spec_name: string; format: string } | null
}

export default function EditAutomationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const [automation, setAutomation] = useState<AutomationWithRelations | null>(null)
  const [formatSpecs, setFormatSpecs] = useState<FormatSpec[]>([])
  const [lenses, setLenses] = useState<Array<{ id: string; name: string }>>([])
  const [categories, setCategories] = useState<string[]>([])
  const [runs, setRuns] = useState<RunRecord[]>([])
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

        // Fetch run history
        const { data: runData } = await supabase
          .from('runs')
          .select('id, created_at, status, news!runs_news_id_fkey(title), format_specs!runs_format_spec_id_fkey(spec_name, format)')
          .eq('automation_id', id)
          .order('created_at', { ascending: false })
          .limit(20)

        setRuns((runData as unknown as RunRecord[]) || [])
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

  return (
    <div className="max-w-3xl mx-auto">
      {/* Header */}
      <div className="mb-8">
        <Link
          href="/dashboard/automations"
          className="inline-flex items-center text-sm text-muted-foreground hover:text-primary mb-4 gap-1"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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

      {/* Run History */}
      <div className="mt-10 rounded-lg border bg-card p-6">
        <div className="flex items-center gap-2 mb-4">
          <Clock className="w-5 h-5 text-primary" />
          <h2 className="text-lg font-bold text-foreground">Run History</h2>
        </div>

        {runs.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4 text-center">
            No runs yet. Use &quot;Run Now&quot; on the automations page to test.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b">
                  <th className="text-left py-2 pr-4 font-semibold text-muted-foreground">Date</th>
                  <th className="text-left py-2 pr-4 font-semibold text-muted-foreground">Article</th>
                  <th className="text-left py-2 pr-4 font-semibold text-muted-foreground">Format</th>
                  <th className="text-left py-2 pr-4 font-semibold text-muted-foreground">Status</th>
                  <th className="text-right py-2 font-semibold text-muted-foreground">Action</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => (
                  <tr key={run.id} className="border-b last:border-0">
                    <td className="py-3 pr-4 text-muted-foreground whitespace-nowrap">
                      {new Date(run.created_at).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="py-3 pr-4 text-foreground max-w-[200px] truncate">
                      {run.news?.title || '-'}
                    </td>
                    <td className="py-3 pr-4">
                      {run.format_specs ? (
                        <Badge variant="secondary" className="text-xs">
                          {run.format_specs.spec_name}
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      <RunStatusBadge status={run.status} />
                    </td>
                    <td className="py-3 text-right">
                      {(run.status === 'complete' || run.status === 'completed') && (
                        <Link
                          href="/dashboard/library"
                          className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                        >
                          View
                          <ExternalLink className="w-3 h-3" />
                        </Link>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

function RunStatusBadge({ status }: { status: string }) {
  switch (status) {
    case 'generating':
      return <Badge variant="outline" className="text-xs border-yellow-500/30 bg-yellow-500/10 text-yellow-700">Generating</Badge>
    case 'complete':
    case 'completed':
      return <Badge variant="outline" className="text-xs border-green-500/30 bg-green-500/10 text-green-700">Complete</Badge>
    case 'failed':
      return <Badge variant="outline" className="text-xs border-destructive/30 bg-destructive/10 text-destructive">Failed</Badge>
    case 'pending':
      return <Badge variant="outline" className="text-xs border-muted-foreground/30 bg-muted text-muted-foreground">Pending</Badge>
    default:
      return <Badge variant="outline" className="text-xs">{status}</Badge>
  }
}
