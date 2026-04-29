'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TemplateCard } from '@/components/figma/TemplateCard'
import { getTemplates, deleteTemplate } from '@/lib/figma/api'
import type { TemplateListItem } from '@/lib/figma/api'
import { BrandKitColors } from '@/components/brand-kit/BrandKitColors'
import { BrandKitGuidelines } from '@/components/brand-kit/BrandKitGuidelines'
import { BrandKitAvatar } from '@/components/brand-kit/BrandKitAvatar'
import { BrandKitFigmaLinks } from '@/components/brand-kit/BrandKitFigmaLinks'
import { DEFAULT_BRAND_COLORS } from '@/types/brand-kit'
import type { BrandKit, BrandColors, BrandKitTemplate } from '@/types/brand-kit'
import { VoicesHub } from '@/components/voices/VoicesHub'
import { VideoTemplateCatalog } from '@/components/video-templates/VideoTemplateCatalog'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import { Download, Upload, AlertCircle, LayoutGrid, Loader2, Trash2, Sparkles, Wand2, CheckCircle2, BookOpen } from 'lucide-react'
import { GenerateTemplateDialog } from '@/components/figma/GenerateTemplateDialog'

const VALID_TABS = ['design-templates', 'brand-kit', 'voices', 'video-templates'] as const
type TabValue = typeof VALID_TABS[number]

export default function TemplatesPage() {
  const searchParams = useSearchParams()
  const tabParam = searchParams.get('tab')
  const initialTab: TabValue = (VALID_TABS as readonly string[]).includes(tabParam || '')
    ? (tabParam as TabValue)
    : 'design-templates'

  // Current user (needed for video templates tab)
  const [userId, setUserId] = useState<string | null>(null)
  useEffect(() => {
    createClient().auth.getUser().then(({ data }) => {
      setUserId(data.user?.id || null)
    })
  }, [])
  const adminIds = (process.env.NEXT_PUBLIC_ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
  const isAdmin = Boolean(userId && adminIds.includes(userId))

  // Figma templates state
  const [templates, setTemplates] = useState<TemplateListItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Delete state
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null)
  const [showDeleteAll, setShowDeleteAll] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  // Generate dialog state
  const [showGenerateDialog, setShowGenerateDialog] = useState(false)

  // Brand kit state
  const [brandKit, setBrandKit] = useState<BrandKit | null>(null)
  const [brandKitLoading, setBrandKitLoading] = useState(true)
  const [colors, setColors] = useState<BrandColors>(DEFAULT_BRAND_COLORS)
  const [brandKitTemplates, setBrandKitTemplates] = useState<BrandKitTemplate[]>([])
  const [guidelines, setGuidelines] = useState('')
  const [avatarUrl, setAvatarUrl] = useState('')

  // Auto-populate state
  const [isAutoPopulating, setIsAutoPopulating] = useState(false)
  const [autoPopulateMessage, setAutoPopulateMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null)

  // Load Figma templates
  useEffect(() => {
    loadTemplates()
  }, [])

  // Load brand kit data
  useEffect(() => {
    loadBrandKit()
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

  const loadBrandKit = async () => {
    setBrandKitLoading(true)
    try {
      const response = await fetch('/api/brand-kit')
      const data = await response.json()
      if (data.success && data.brandKit) {
        setBrandKit(data.brandKit)
        setColors(data.brandKit.colors || DEFAULT_BRAND_COLORS)
        setBrandKitTemplates(data.brandKit.templates || [])
        setGuidelines(data.brandKit.guidelines || '')
        setAvatarUrl(data.brandKit.avatar_url || '')
      }
    } catch {
      // Brand kit not found is fine — user hasn't created one yet
    } finally {
      setBrandKitLoading(false)
    }
  }

  const handleAutoPopulate = async () => {
    setIsAutoPopulating(true)
    setAutoPopulateMessage(null)
    try {
      const response = await fetch('/api/brand-kit/auto-populate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ save: true }),
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to extract brand data')
      }

      if (!data.hasData) {
        setAutoPopulateMessage({
          type: 'info',
          text: data.message || 'No brand knowledge found. Upload brand documents first.',
        })
        return
      }

      // Update local state with extracted data
      if (data.colors) setColors(data.colors)
      if (data.guidelines) setGuidelines(data.guidelines)
      if (data.logoUrl) setAvatarUrl(data.logoUrl)

      setAutoPopulateMessage({
        type: 'success',
        text: 'Colors, guidelines, and fonts extracted and saved automatically.',
      })
    } catch (error) {
      setAutoPopulateMessage({
        type: 'error',
        text: error instanceof Error ? error.message : 'Failed to auto-populate brand kit',
      })
    } finally {
      setIsAutoPopulating(false)
    }
  }

  const handleDeleteOne = useCallback((id: string) => {
    const t = templates.find(t => t.id === id)
    setDeleteTarget({ id, name: t?.name || 'this template' })
  }, [templates])

  const confirmDeleteOne = async () => {
    if (!deleteTarget) return
    setIsDeleting(true)
    try {
      await deleteTemplate(deleteTarget.id)
      setTemplates(prev => prev.filter(t => t.id !== deleteTarget.id))
      setDeleteTarget(null)
    } catch (err: any) {
      setError(err.message || 'Failed to delete template')
    } finally {
      setIsDeleting(false)
    }
  }

  const confirmDeleteAll = async () => {
    setIsDeleting(true)
    try {
      await Promise.all(templates.map(t => deleteTemplate(t.id)))
      setTemplates([])
      setShowDeleteAll(false)
    } catch (err: any) {
      setError(err.message || 'Failed to delete templates')
      // Reload to get actual state
      loadTemplates()
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <div className="p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-display font-bold text-foreground">Templates</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage your design templates and brand assets.
          </p>
        </div>
      </div>

      {/* Tabs */}
      <Tabs defaultValue={initialTab} className="space-y-6">
        <TabsList className="bg-card p-1 rounded-lg border grid grid-cols-4 w-full max-w-2xl">
          <TabsTrigger
            value="design-templates"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            Design Templates
          </TabsTrigger>
          <TabsTrigger
            value="brand-kit"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            Brand Kit
          </TabsTrigger>
          <TabsTrigger
            value="voices"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            Voices
          </TabsTrigger>
          <TabsTrigger
            value="video-templates"
            className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md"
          >
            Video Templates
          </TabsTrigger>
        </TabsList>

        {/* Design Templates Tab */}
        <TabsContent value="design-templates" className="space-y-6">
          {/* Action Buttons */}
          <div className="flex items-center justify-between gap-3">
            <div>
              {templates.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2 text-destructive hover:text-destructive hover:bg-destructive/5 border-destructive/30"
                  onClick={() => setShowDeleteAll(true)}
                >
                  <Trash2 className="w-4 h-4" />
                  Delete All ({templates.length})
                </Button>
              )}
            </div>
            <div className="flex items-center gap-3">
              <Link href="/dashboard/templates/plugin">
                <Button variant="outline" size="sm" className="gap-2">
                  <Download className="w-4 h-4" />
                  Get Plugin
                </Button>
              </Link>
              <Button
                variant="outline"
                size="sm"
                className="gap-2"
                onClick={() => setShowGenerateDialog(true)}
              >
                <Sparkles className="w-4 h-4" />
                Generate Template
              </Button>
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
            <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-6">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-destructive flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="font-semibold text-foreground mb-1">Failed to load templates</p>
                  <p className="text-sm text-muted-foreground">{error}</p>
                  <Button variant="outline" size="sm" onClick={() => { setError(null); loadTemplates() }} className="mt-3">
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
              <div className="flex items-center gap-3">
                <Link href="/dashboard/templates/upload">
                  <Button size="sm">Upload Your First Template</Button>
                </Link>
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-2"
                  onClick={() => setShowGenerateDialog(true)}
                >
                  <Sparkles className="w-4 h-4" />
                  Generate from Brand
                </Button>
              </div>
            </div>
          )}

          {/* Template Grid */}
          {!isLoading && !error && templates.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {templates.map((template) => (
                <TemplateCard
                  key={template.id}
                  id={template.id}
                  name={template.name}
                  inputFieldCount={template.input_field_count}
                  previewUrl={template.preview_url}
                  dimensions={`${template.width}x${template.height}`}
                  onDelete={handleDeleteOne}
                  preloadedLayers={(template as any).layers}
                  backgroundColor={(template as any).background_color}
                />
              ))}
            </div>
          )}

          {/* Figma Links Accordion */}
          {!brandKitLoading && (
            <BrandKitFigmaLinks
              templates={brandKitTemplates}
              onTemplatesChange={setBrandKitTemplates}
              figmaTemplates={templates}
            />
          )}
        </TabsContent>

        {/* Brand Kit Tab */}
        <TabsContent value="brand-kit" className="space-y-8">
          {brandKitLoading ? (
            <div className="flex items-center justify-center h-64">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
          ) : (
            <>
              {/* Auto-populate from Brand Knowledge */}
              <div className="rounded-lg border bg-card overflow-hidden">
                <div className="p-6">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1">
                      <h3 className="text-lg font-display font-bold text-foreground mb-1">Auto-populate from Brand Knowledge</h3>
                      <p className="text-muted-foreground text-sm">
                        Automatically extract colors, fonts, and guidelines from your uploaded brand documents, social media posts, and website analysis.
                      </p>
                    </div>
                    <Button
                      onClick={handleAutoPopulate}
                      disabled={isAutoPopulating}
                      size="sm"
                      variant="outline"
                      className="gap-2 shrink-0"
                    >
                      {isAutoPopulating ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Wand2 className="w-4 h-4" />
                      )}
                      {isAutoPopulating ? 'Extracting...' : 'Auto-populate'}
                    </Button>
                  </div>
                  {autoPopulateMessage && (
                    <div className={`mt-4 flex items-start gap-2 text-sm font-medium ${
                      autoPopulateMessage.type === 'success' ? 'text-green-700' :
                      autoPopulateMessage.type === 'error' ? 'text-destructive' :
                      'text-muted-foreground'
                    }`}>
                      {autoPopulateMessage.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                      ) : autoPopulateMessage.type === 'error' ? (
                        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                      )}
                      {autoPopulateMessage.text}
                    </div>
                  )}
                </div>
              </div>

              <BrandKitColors colors={colors} onColorsChange={setColors} />
              <BrandKitGuidelines guidelines={guidelines} onGuidelinesChange={setGuidelines} />
              <BrandKitAvatar avatarUrl={avatarUrl} onAvatarUrlChange={setAvatarUrl} />
            </>
          )}
        </TabsContent>

        {/* Voices Tab */}
        <TabsContent value="voices" className="space-y-8">
          <VoicesHub />
        </TabsContent>

        {/* Video Templates Tab */}
        <TabsContent value="video-templates" className="space-y-8">
          {/* Handbook link — scoped to this tab only */}
          <div className="flex items-center justify-end">
            <Link
              href="/dashboard/handbook"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
            >
              <BookOpen className="w-4 h-4" />
              Template Handbook
            </Link>
          </div>
          {userId ? (
            <>
              <VideoTemplateCatalog userId={userId} isAdmin={isAdmin} />
            </>
          ) : (
            <div className="flex items-center justify-center h-64">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Delete Single Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="rounded-lg border bg-card p-6 max-w-md w-full mx-4 shadow-xl">
            <h3 className="text-lg font-display font-bold text-foreground mb-2">Delete Template?</h3>
            <p className="text-muted-foreground text-sm mb-6">
              Are you sure you want to delete <span className="font-semibold text-foreground">{deleteTarget.name}</span>? This action cannot be undone.
            </p>
            <div className="flex gap-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDeleteTarget(null)}
                disabled={isDeleting}
                className="flex-1"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={confirmDeleteOne}
                disabled={isDeleting}
                className="flex-1 gap-2"
              >
                {isDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                {isDeleting ? 'Deleting...' : 'Delete'}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Generate Template Dialog */}
      <GenerateTemplateDialog
        open={showGenerateDialog}
        onOpenChange={setShowGenerateDialog}
        onTemplateCreated={loadTemplates}
      />

      {/* Delete All Confirmation Modal */}
      {showDeleteAll && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="rounded-lg border bg-card p-6 max-w-md w-full mx-4 shadow-xl">
            <h3 className="text-lg font-display font-bold text-foreground mb-2">Delete All Templates?</h3>
            <p className="text-muted-foreground text-sm mb-2">
              This will permanently delete all <span className="font-semibold text-foreground">{templates.length} template{templates.length !== 1 ? 's' : ''}</span> and their layers.
            </p>
            <p className="text-destructive text-sm font-medium mb-6">
              This action cannot be undone.
            </p>
            <div className="flex gap-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowDeleteAll(false)}
                disabled={isDeleting}
                className="flex-1"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={confirmDeleteAll}
                disabled={isDeleting}
                className="flex-1 gap-2"
              >
                {isDeleting && <Loader2 className="w-4 h-4 animate-spin" />}
                {isDeleting ? 'Deleting...' : `Delete All (${templates.length})`}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
