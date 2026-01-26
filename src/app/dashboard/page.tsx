import { createClient } from '@/lib/supabase/server'
import Link from 'next/link'
import { Button } from '@/components/ui/Button'

export default async function DashboardPage() {
  const supabase = await createClient()

  // Fetch user's stats
  const {
    data: { user },
  } = await supabase.auth.getUser()

  // Get counts from database (these will return 0 for now until we populate data)
  const { count: lensCount } = await supabase
    .from('lenses')
    .select('*', { count: 'exact', head: true })
    .eq('publisher_id', user?.id || '')

  const { count: contentCount } = await supabase
    .from('content_outputs')
    .select('*', { count: 'exact', head: true })

  const { count: runsCount } = await supabase
    .from('runs')
    .select('*', { count: 'exact', head: true })
    .eq('publisher_id', user?.id || '')

  const stats = [
    {
      label: 'House Lenses',
      value: lensCount || 0,
      icon: (
        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
        </svg>
      ),
      href: '/dashboard/lens',
      color: 'bg-brand',
    },
    {
      label: 'Content Pieces',
      value: contentCount || 0,
      icon: (
        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      ),
      href: '/dashboard/history',
      color: 'bg-emerald-500',
    },
    {
      label: 'Total Runs',
      value: runsCount || 0,
      icon: (
        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
        </svg>
      ),
      href: '/dashboard/history',
      color: 'bg-amber-500',
    },
    {
      label: 'Available Articles',
      value: '100+',
      icon: (
        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z" />
        </svg>
      ),
      href: '/dashboard/articles',
      color: 'bg-blue-500',
    },
  ]

  const quickActions = [
    {
      title: 'Create New Content',
      description: 'Transform news into your brand voice',
      icon: (
        <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
        </svg>
      ),
      href: '/dashboard/create',
      color: 'bg-brand',
    },
    {
      title: 'Manage Lenses',
      description: 'Create and edit your House Lenses',
      icon: (
        <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
        </svg>
      ),
      href: '/dashboard/lens',
      color: 'bg-emerald-500',
    },
    {
      title: 'Browse Articles',
      description: 'Explore trending news to transform',
      icon: (
        <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 20H5a2 2 0 01-2-2V6a2 2 0 012-2h10a2 2 0 012 2v1m2 13a2 2 0 01-2-2V7m2 13a2 2 0 002-2V9a2 2 0 00-2-2h-2m-4-3H9M7 16h6M7 8h6v4H7V8z" />
        </svg>
      ),
      href: '/dashboard/articles',
      color: 'bg-blue-500',
    },
  ]

  return (
    <div className="max-w-7xl mx-auto">
      {/* Welcome Section */}
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-neutral-900 mb-2">
          Welcome back, {user?.user_metadata?.display_name || 'Publisher'}!
        </h1>
        <p className="text-neutral-600">
          Here's what's happening with your content today.
        </p>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        {stats.map((stat) => (
          <Link
            key={stat.label}
            href={stat.href}
            className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-6 shadow-lg shadow-black/5 hover:scale-105 transition-all duration-300 group"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm font-semibold text-neutral-600 mb-1">
                  {stat.label}
                </p>
                <p className="text-3xl font-bold text-neutral-900">
                  {stat.value}
                </p>
              </div>
              <div className={`${stat.color} p-3 rounded-xl text-white group-hover:scale-110 transition-transform`}>
                {stat.icon}
              </div>
            </div>
          </Link>
        ))}
      </div>

      {/* Quick Actions */}
      <div className="mb-8">
        <h2 className="text-xl font-bold text-neutral-900 mb-4">
          Quick Actions
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {quickActions.map((action) => (
            <Link
              key={action.title}
              href={action.href}
              className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-6 shadow-lg shadow-black/5 hover:shadow-xl hover:-translate-y-1 transition-all duration-300 group"
            >
              <div className={`${action.color} p-4 rounded-xl text-white inline-flex mb-4 group-hover:scale-110 transition-transform`}>
                {action.icon}
              </div>
              <h3 className="text-lg font-bold text-neutral-900 mb-2">
                {action.title}
              </h3>
              <p className="text-neutral-600 text-sm">
                {action.description}
              </p>
            </Link>
          ))}
        </div>
      </div>

      {/* Getting Started */}
      {(lensCount === 0 || lensCount === null) && (
        <div className="bg-gradient-to-r from-brand to-brand-light rounded-2xl p-8 text-white">
          <div className="flex items-start gap-6">
            <div className="w-12 h-12 bg-white/20 rounded-xl flex items-center justify-center flex-shrink-0">
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
            </div>
            <div className="flex-1">
              <h3 className="text-2xl font-bold mb-2">
                Get Started with Your First Lens
              </h3>
              <p className="text-white/90 mb-6">
                Create your House Lens to capture your unique voice, editorial perspective, and content style. This is the foundation for all your AI-generated content.
              </p>
              <Link href="/dashboard/lens">
                <Button variant="outline" size="lg" className="bg-white text-brand hover:bg-white/90">
                  Create Your First Lens
                </Button>
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Recent Activity (Placeholder) */}
      <div className="mt-8">
        <h2 className="text-xl font-bold text-neutral-900 mb-4">
          Recent Activity
        </h2>
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-8 shadow-lg shadow-black/5 text-center">
          <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
          </div>
          <p className="text-neutral-600">
            Your content generation history will appear here
          </p>
        </div>
      </div>
    </div>
  )
}