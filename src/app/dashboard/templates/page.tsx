'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/LegacyButton'
import { TemplateCard } from '@/components/figma/TemplateCard'
import { getTemplates, mapListItemToTemplate } from '@/lib/figma/api'
import type { BackendTemplateListItem } from '@/lib/figma/api'
import Link from 'next/link'

export default function TemplatesPage() {
  const [templates, setTemplates] = useState<BackendTemplateListItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    loadTemplates()
  }, [])

  const loadTemplates = async () => {
    setIsLoading(true)
    setError(null)
    try {
      const data = await getTemplates()
      setTemplates(data)
    } catch (err: any) {
      setError(err.message || 'Failed to load templates')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-bold text-neutral-900">Templates</h1>
          <p className="text-neutral-600 mt-1">
            Manage your Figma template designs for automated graphic generation.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/dashboard/templates/plugin">
            <Button
              variant="outline"
              size="sm"
              leftIcon={
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                </svg>
              }
            >
              Get Plugin
            </Button>
          </Link>
          <Link href="/dashboard/templates/upload">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
                </svg>
              }
            >
              Upload Template
            </Button>
          </Link>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-6 mb-6">
          <div className="flex items-start gap-3">
            <svg className="w-6 h-6 text-red-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <div className="flex-1">
              <p className="font-semibold text-red-900 mb-1">Failed to load templates</p>
              <p className="text-sm text-red-700">{error}</p>
              <Button variant="outline" size="sm" onClick={loadTemplates} className="mt-3">
                Try Again
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Loading State */}
      {isLoading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {[...Array(6)].map((_, i) => (
            <div key={i} className="bg-white rounded-xl border border-neutral-200 p-4 animate-pulse">
              <div className="w-full aspect-video bg-neutral-100 rounded-lg mb-4" />
              <div className="h-4 bg-neutral-100 rounded w-3/4 mb-2" />
              <div className="h-3 bg-neutral-100 rounded w-1/3" />
            </div>
          ))}
        </div>
      )}

      {/* Empty State */}
      {!isLoading && !error && templates.length === 0 && (
        <div className="flex flex-col items-center justify-center py-20">
          <svg className="w-16 h-16 text-neutral-300 mb-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z" />
          </svg>
          <h3 className="text-lg font-semibold text-neutral-900 mb-2">No templates yet</h3>
          <p className="text-neutral-500 mb-6 text-center max-w-md">
            Upload a Figma plugin export to create your first template for automated graphic generation.
          </p>
          <Link href="/dashboard/templates/upload">
            <Button variant="secondary" size="sm">
              Upload Your First Template
            </Button>
          </Link>
        </div>
      )}

      {/* Template Grid */}
      {!isLoading && !error && templates.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {templates.map((template) => (
            <TemplateCard
              key={template.template_id}
              id={template.template_id}
              name={template.name}
              inputFieldCount={template.input_fields.length}
            />
          ))}
        </div>
      )}
    </div>
  )
}
