'use client'

import { useState, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { TemplateCard } from '@/components/figma/TemplateCard'
import { getTemplates, mapListItemToTemplate } from '@/lib/figma/api'
import type { BackendTemplateListItem } from '@/lib/figma/api'
import Link from 'next/link'
import { Download, Upload, AlertCircle, LayoutGrid, Loader2 } from 'lucide-react'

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
          <h1 className="text-2xl font-display font-bold text-foreground">Templates</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage your Figma template designs for automated graphic generation.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/dashboard/templates/plugin">
            <Button variant="outline" size="sm" className="gap-2">
              <Download className="w-4 h-4" />
              Get Plugin
            </Button>
          </Link>
          <Link href="/dashboard/templates/upload">
            <Button size="sm" className="gap-2">
              <Upload className="w-4 h-4" />
              Upload Template
            </Button>
          </Link>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-6 mb-6">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-destructive flex-shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-foreground mb-1">Failed to load templates</p>
              <p className="text-sm text-muted-foreground">{error}</p>
              <Button variant="outline" size="sm" onClick={loadTemplates} className="mt-3">
                Try Again
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Loading State */}
      {isLoading && (
        <div className="flex items-center justify-center h-64">
          <Loader2 className="w-8 h-8 animate-spin text-primary" />
        </div>
      )}

      {/* Empty State */}
      {!isLoading && !error && templates.length === 0 && (
        <div className="flex flex-col items-center justify-center py-20">
          <LayoutGrid className="w-12 h-12 text-muted-foreground/40 mb-4" />
          <h3 className="text-lg font-display font-semibold text-foreground mb-2">No templates yet</h3>
          <p className="text-sm text-muted-foreground mb-6 text-center max-w-md">
            Upload a Figma plugin export to create your first template for automated graphic generation.
          </p>
          <Link href="/dashboard/templates/upload">
            <Button size="sm">Upload Your First Template</Button>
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
