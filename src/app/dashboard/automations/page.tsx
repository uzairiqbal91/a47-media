'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { createClient } from '@/lib/supabase/client'
import type { AutomationWithRelations } from '@/types/database'
import { AutomationCard } from '@/components/automations/AutomationCard'

const MAX_AUTOMATIONS = 4

export default function AutomationsPage() {
  const [automations, setAutomations] = useState<AutomationWithRelations[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchAutomations = async () => {
    try {
      const response = await fetch('/api/automations')
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to fetch automations')
      }

      setAutomations(data.automations || [])
    } catch (err: any) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchAutomations()
  }, [])

  const handleToggle = async (id: string) => {
    try {
      const response = await fetch(`/api/automations/${id}/toggle`, {
        method: 'POST',
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to toggle automation')
      }

      setAutomations(prev =>
        prev.map(a => (a.id === id ? data.automation : a))
      )
    } catch (err: any) {
      setError(err.message)
    }
  }

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure you want to delete this automation?')) return

    try {
      const response = await fetch(`/api/automations/${id}`, {
        method: 'DELETE',
      })

      if (!response.ok) {
        const data = await response.json()
        throw new Error(data.error || 'Failed to delete automation')
      }

      setAutomations(prev => prev.filter(a => a.id !== id))
    } catch (err: any) {
      setError(err.message)
    }
  }

  const activeCount = automations.filter(a => a.status === 'active').length
  const totalRunCount = automations.reduce((sum, a) => sum + (a.run_count || 0), 0)

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto">
        <div className="flex items-center justify-center h-64">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-3xl font-bold text-neutral-900 mb-2">Automations</h1>
          <p className="text-neutral-600">
            Set up automatic content generation workflows
          </p>
        </div>
        <Link
          href="/dashboard/automations/create"
          className={`px-6 py-3 rounded-xl text-sm font-semibold transition-colors ${
            automations.length >= MAX_AUTOMATIONS
              ? 'bg-neutral-200 text-neutral-500 cursor-not-allowed'
              : 'bg-brand text-white hover:bg-brand/90'
          }`}
          onClick={(e) => {
            if (automations.length >= MAX_AUTOMATIONS) {
              e.preventDefault()
              setError(`Maximum ${MAX_AUTOMATIONS} automations allowed. Please delete an existing automation first.`)
            }
          }}
        >
          + Create Automation
        </Link>
      </div>

      {/* Error Message */}
      {error && (
        <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl text-red-800">
          <div className="flex items-start gap-3">
            <svg className="w-5 h-5 flex-shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
            </svg>
            <p className="text-sm font-medium">{error}</p>
            <button onClick={() => setError(null)} className="ml-auto text-red-600 hover:text-red-800">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4 mb-8">
        <div className="bg-white/40 backdrop-blur-xl rounded-xl border border-white/80 p-4 shadow-lg shadow-black/5">
          <p className="text-sm text-neutral-500 mb-1">Total Automations</p>
          <p className="text-2xl font-bold text-neutral-900">{automations.length} / {MAX_AUTOMATIONS}</p>
        </div>
        <div className="bg-white/40 backdrop-blur-xl rounded-xl border border-white/80 p-4 shadow-lg shadow-black/5">
          <p className="text-sm text-neutral-500 mb-1">Active</p>
          <p className="text-2xl font-bold text-emerald-600">{activeCount}</p>
        </div>
        <div className="bg-white/40 backdrop-blur-xl rounded-xl border border-white/80 p-4 shadow-lg shadow-black/5">
          <p className="text-sm text-neutral-500 mb-1">Total Runs</p>
          <p className="text-2xl font-bold text-neutral-900">{totalRunCount}</p>
        </div>
      </div>

      {/* Automations Grid */}
      {automations.length === 0 ? (
        <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 p-12 shadow-lg shadow-black/5 text-center">
          <div className="w-16 h-16 bg-neutral-100 rounded-full flex items-center justify-center mx-auto mb-4">
            <svg className="w-8 h-8 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
          </div>
          <p className="text-neutral-600 text-lg mb-2">No automations yet</p>
          <p className="text-neutral-500 text-sm mb-6">Create your first automation to start generating content automatically</p>
          <Link
            href="/dashboard/automations/create"
            className="inline-flex items-center px-6 py-3 bg-brand text-white rounded-xl text-sm font-semibold hover:bg-brand/90 transition-colors"
          >
            + Create Automation
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {automations.map((automation) => (
            <AutomationCard
              key={automation.id}
              automation={automation}
              onToggle={handleToggle}
              onDelete={handleDelete}
            />
          ))}
        </div>
      )}

      {/* Info Banner */}
      {automations.length > 0 && automations.length < MAX_AUTOMATIONS && (
        <div className="mt-8 p-4 bg-blue-50 border border-blue-200 rounded-xl">
          <div className="flex items-start gap-3">
            <svg className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div>
              <p className="text-sm font-medium text-blue-800">How Automations Work</p>
              <p className="text-sm text-blue-700 mt-1">
                Active automations run on schedule. The system selects matching articles, generates content using your House Lens, and notifies you when new content is ready for review.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
