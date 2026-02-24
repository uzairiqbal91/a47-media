'use client'

import { useMemo } from 'react'
import type { LibraryRun } from '@/types/library'
import {
  PieChart,
  Pie,
  Cell,
  Tooltip,
  Legend,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  BarChart,
  Bar,
  ResponsiveContainer,
} from 'recharts'
import { BarChart3, TrendingUp, Eye, Calendar, Plus } from 'lucide-react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'

interface LibraryAnalyticsProps {
  runs: LibraryRun[]
}

const FORMAT_COLORS: Record<string, string> = {
  video: '#FF3C51',
  audio: '#12122E',
  text: '#727378',
  graphic: '#3B82F6',
}

function mode(arr: string[]): string | null {
  if (arr.length === 0) return null
  const counts = new Map<string, number>()
  arr.forEach((v) => counts.set(v, (counts.get(v) ?? 0) + 1))
  let best = ''
  let max = 0
  counts.forEach((count, key) => {
    if (count > max) {
      max = count
      best = key
    }
  })
  return best || null
}

export function LibraryAnalytics({ runs }: LibraryAnalyticsProps) {
  // Summary stats
  const totalGenerations = runs.length

  const mostUsedFormat = useMemo(
    () =>
      mode(
        runs
          .map((r) => r.format_specs?.spec_name)
          .filter((v): v is string => !!v)
      ),
    [runs]
  )

  const mostUsedLens = useMemo(
    () =>
      mode(
        runs
          .map((r) => r.lens_versions?.lenses?.name)
          .filter((v): v is string => !!v)
      ),
    [runs]
  )

  const thisMonthCount = useMemo(() => {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
    return runs.filter((r) => new Date(r.created_at) >= monthStart).length
  }, [runs])

  // Format breakdown data
  const formatData = useMemo(() => {
    const counts = new Map<string, number>()
    runs.forEach((r) => {
      const f = r.format_specs?.format
      if (f) counts.set(f, (counts.get(f) ?? 0) + 1)
    })
    return Array.from(counts.entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value)
  }, [runs])

  // Generation over time (by week, last 90 days)
  const timeData = useMemo(() => {
    if (runs.length === 0) return []

    const now = new Date()
    const cutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000)

    // Get all runs in range (or all if < 90 days of data)
    const oldestRun = new Date(runs[runs.length - 1]?.created_at)
    const startDate = oldestRun > cutoff ? oldestRun : cutoff

    // Group by week
    const weeks = new Map<string, number>()
    runs.forEach((r) => {
      const d = new Date(r.created_at)
      if (d < startDate) return
      // Get Monday of the week
      const day = d.getDay()
      const diff = d.getDate() - day + (day === 0 ? -6 : 1)
      const monday = new Date(d)
      monday.setDate(diff)
      const key = monday.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      })
      weeks.set(key, (weeks.get(key) ?? 0) + 1)
    })

    return Array.from(weeks.entries()).map(([week, count]) => ({
      week,
      count,
    }))
  }, [runs])

  // Top lenses
  const lensData = useMemo(() => {
    const counts = new Map<string, number>()
    runs.forEach((r) => {
      const name = r.lens_versions?.lenses?.name
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
    })
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
  }, [runs])

  // Empty state
  if (runs.length === 0) {
    return (
      <div className="py-16 text-center">
        <BarChart3 className="w-12 h-12 text-muted-foreground/40 mx-auto mb-3" />
        <h3 className="text-lg font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-2">
          No analytics yet
        </h3>
        <p className="text-sm text-muted-foreground mb-6">
          Generate content to see usage statistics and trends
        </p>
        <Link href="/dashboard/create">
          <Button className="gap-2 bg-primary hover:bg-primary/85">
            <Plus className="w-4 h-4" />
            Create Content
          </Button>
        </Link>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Summary stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Generations"
          value={String(totalGenerations)}
          icon={<BarChart3 className="w-4 h-4 text-primary" />}
        />
        <StatCard
          label="Most Used Format"
          value={mostUsedFormat ?? '—'}
          icon={<TrendingUp className="w-4 h-4 text-primary" />}
        />
        <StatCard
          label="Most Used Lens"
          value={mostUsedLens ?? '—'}
          icon={<Eye className="w-4 h-4 text-primary" />}
        />
        <StatCard
          label="This Month"
          value={String(thisMonthCount)}
          icon={<Calendar className="w-4 h-4 text-primary" />}
        />
      </div>

      {/* Charts grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Format Breakdown — Donut */}
        <div
          className="rounded-lg border bg-card p-5"
          role="img"
          aria-label="Format breakdown chart"
        >
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-4">
            Format Breakdown
          </h3>
          <ResponsiveContainer width="100%" height={280}>
            <PieChart>
              <Pie
                data={formatData}
                cx="50%"
                cy="50%"
                innerRadius={60}
                outerRadius={90}
                paddingAngle={3}
                dataKey="value"
                label={({ name, percent }) =>
                  `${name} ${((percent ?? 0) * 100).toFixed(0)}%`
                }
              >
                {formatData.map((entry) => (
                  <Cell
                    key={entry.name}
                    fill={FORMAT_COLORS[entry.name] ?? '#9CA3AF'}
                  />
                ))}
              </Pie>
              <Tooltip />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </div>

        {/* Top Lenses — Horizontal bar */}
        <div
          className="rounded-lg border bg-card p-5"
          role="img"
          aria-label="Top lenses chart"
        >
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-4">
            Top Lenses
          </h3>
          {lensData.length > 0 ? (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart
                data={lensData}
                layout="vertical"
                margin={{ top: 10, right: 20, bottom: 10, left: 10 }}
              >
                <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                <XAxis type="number" allowDecimals={false} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={120}
                  tick={{ fontSize: 12 }}
                />
                <Tooltip />
                <Bar dataKey="count" fill="#FF3C51" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-8">
              No lens data available
            </p>
          )}
        </div>

        {/* Generation Over Time — Area chart (full width) */}
        <div
          className="rounded-lg border bg-card p-5 lg:col-span-2"
          role="img"
          aria-label="Generation over time chart"
        >
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground mb-4">
            Generation Over Time
          </h3>
          {timeData.length > 1 ? (
            <ResponsiveContainer width="100%" height={280}>
              <AreaChart
                data={timeData}
                margin={{ top: 10, right: 20, bottom: 10, left: 10 }}
              >
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="week" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Area
                  type="monotone"
                  dataKey="count"
                  stroke="#FF3C51"
                  fill="#FF3C51"
                  fillOpacity={0.15}
                  strokeWidth={2}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <p className="text-sm text-muted-foreground text-center py-8">
              Need at least 2 weeks of data for trend chart
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

function StatCard({
  label,
  value,
  icon,
}: {
  label: string
  value: string
  icon: React.ReactNode
}) {
  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex items-center gap-2 mb-2">
        {icon}
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>
      <p className="text-xl font-['Saira_Semi_Condensed',sans-serif] font-bold text-foreground truncate">
        {value}
      </p>
    </div>
  )
}
