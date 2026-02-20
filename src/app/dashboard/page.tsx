'use client'

import { useState, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import { Button } from '@/components/ui/LegacyButton'
import { StatsStrip } from '@/components/dashboard/StatsStrip'
import { TrendingSources } from '@/components/dashboard/TrendingSources'
import { ContentPipeline } from '@/components/dashboard/ContentPipeline'

export default function DashboardPage() {
  const [user, setUser] = useState<any>(null)
  const [stats, setStats] = useState({ lensCount: 0, contentCount: 0, monthlyCount: 0 })
  const [activeLens, setActiveLens] = useState<any>(null)
  const [allArticles, setAllArticles] = useState<any[]>([])
  const [inProgressRuns, setInProgressRuns] = useState<any[]>([])
  const [completedRuns, setCompletedRuns] = useState<any[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchData()
  }, [])

  const fetchData = async () => {
    const supabase = createClient()

    const { data: { user: currentUser } } = await supabase.auth.getUser()
    setUser(currentUser)

    if (currentUser) {
      const [
        lensResult,
        contentResult,
        monthlyResult,
        activeLensResult,
        articlesResult,
        inProgressResult,
        completedResult
      ] = await Promise.all([
        // Total lenses
        supabase
          .from('lenses')
          .select('*', { count: 'exact', head: true })
          .eq('publisher_id', currentUser.id),
        // Total content pieces
        supabase
          .from('content_outputs')
          .select('*', { count: 'exact', head: true }),
        // Content this month
        supabase
          .from('content_outputs')
          .select('*', { count: 'exact', head: true })
          .gte('created_at', new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString()),
        // Get most recent lens
        supabase
          .from('lenses')
          .select(`
            id,
            name,
            lens_versions (
              id,
              is_definitive,
              created_at
            )
          `)
          .eq('publisher_id', currentUser.id)
          .order('created_at', { ascending: false })
          .limit(1),
        // Fetch articles (limit for dashboard, full list in Library)
        // Only show editorial articles — user-searched articles are private to the wizard
        supabase
          .from('news')
          .select('*')
          .eq('source_type', 'editorial')
          .order('date', { ascending: false })
          .limit(50),
        // In-progress runs
        supabase
          .from('runs')
          .select(`
            id,
            status,
            created_at,
            news!runs_news_id_fkey (
              title
            ),
            format_specs!runs_format_spec_id_fkey (
              spec_name,
              format
            )
          `)
          .eq('publisher_id', currentUser.id)
          .neq('status', 'completed')
          .order('created_at', { ascending: false })
          .limit(5),
        // Completed runs
        supabase
          .from('runs')
          .select(`
            id,
            status,
            created_at,
            completed_at,
            news!runs_news_id_fkey (
              title
            ),
            format_specs!runs_format_spec_id_fkey (
              spec_name,
              format
            )
          `)
          .eq('publisher_id', currentUser.id)
          .eq('status', 'completed')
          .order('completed_at', { ascending: false })
          .limit(10)
      ])

      setStats({
        lensCount: lensResult.count || 0,
        contentCount: contentResult.count || 0,
        monthlyCount: monthlyResult.count || 0
      })

      if (activeLensResult.data && activeLensResult.data.length > 0) {
        setActiveLens(activeLensResult.data[0])
      }

      if (articlesResult.data) {
        setAllArticles(articlesResult.data)
      }

      if (inProgressResult.data) {
        setInProgressRuns(inProgressResult.data)
      }

      if (completedResult.data) {
        setCompletedRuns(completedResult.data)
      }
    }

    setLoading(false)
  }

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
        </div>
      </div>
    )
  }

  const hasLens = stats.lensCount > 0
  const displayName = user?.user_metadata?.display_name || user?.email?.split('@')[0] || ''

  return (
    <div className="max-w-7xl mx-auto">
      {/* Greeting */}
      <div className="mb-6">
        <h1 className="text-2xl font-light text-neutral-900">
          Welcome back{displayName ? `, ${displayName}` : ''}
        </h1>
      </div>

      {/* Stats Strip */}
      <div className="mb-6">
        <StatsStrip
          monthlyCount={stats.monthlyCount}
          totalCount={stats.contentCount}
          lensAligned={null}
        />
      </div>

      {/* No Lens Prompt */}
      {!hasLens && (
        <div className="glass-card rounded-2xl p-6 mb-6 border-l-4 border-l-brand">
          <div className="flex items-start gap-4">
            <div className="w-10 h-10 bg-brand/10 rounded-xl flex items-center justify-center flex-shrink-0">
              <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
              </svg>
            </div>
            <div className="flex-1">
              <h3 className="text-lg font-semibold text-neutral-900 mb-1">Create your House Lens first</h3>
              <p className="text-neutral-600 text-sm mb-4">
                Define your brand voice and editorial perspective to start transforming content.
              </p>
              <Link href="/dashboard/lens">
                <Button variant="primary" size="sm">
                  Create Your Lens
                </Button>
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Active Lens Indicator (compact) */}
      {hasLens && activeLens && (
        <div className="flex items-center gap-3 mb-6 px-1">
          <div className="flex items-center gap-2 text-sm text-neutral-600">
            <div className="w-2 h-2 rounded-full bg-brand" />
            <span>Active Lens:</span>
            <span className="font-medium text-neutral-900">{activeLens.name}</span>
          </div>
          <Link
            href="/dashboard/lens"
            className="text-sm text-brand hover:text-brand/80 font-medium transition-colors"
          >
            Manage
          </Link>
        </div>
      )}

      {/* Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {/* Trending Sources - 65% (3 of 5 columns) */}
        <div className="lg:col-span-3">
          <TrendingSources articles={allArticles} hasLens={hasLens} />
        </div>

        {/* Content Pipeline - 35% (2 of 5 columns) */}
        <div className="lg:col-span-2">
          <ContentPipeline
            inProgressRuns={inProgressRuns}
            completedRuns={completedRuns}
          />
        </div>
      </div>
    </div>
  )
}
