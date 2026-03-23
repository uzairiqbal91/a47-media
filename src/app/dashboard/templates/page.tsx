'use client'

import { useState, useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { TemplateCard } from '@/components/figma/TemplateCard'
import { getTemplates } from '@/lib/figma/api'
import type { TemplateListItem } from '@/lib/figma/api'
import { BrandKitColors } from '@/components/brand-kit/BrandKitColors'
import { BrandKitGuidelines } from '@/components/brand-kit/BrandKitGuidelines'
import { BrandKitAvatar } from '@/components/brand-kit/BrandKitAvatar'
import { BrandKitFigmaLinks } from '@/components/brand-kit/BrandKitFigmaLinks'
import { DEFAULT_BRAND_COLORS } from '@/types/brand-kit'
import type { BrandKit, BrandColors, BrandKitTemplate } from '@/types/brand-kit'
import { VoicesHub } from '@/components/voices/VoicesHub'
import Link from 'next/link'
import { Download, Upload, AlertCircle, LayoutGrid, Loader2, Palette } from 'lucide-react'

export default function TemplatesPage() {
  const searchParams = useSearchParams()
  const tabParam = searchParams.get('tab')
  const initialTab = tabParam === 'brand-kit' ? 'brand-kit' : tabParam === 'voices' ? 'voices' : 'design-templates'

  // Figma templates state
  const [templates, setTemplates] = useState<TemplateListItem[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Brand kit state
  const [brandKit, setBrandKit] = useState<BrandKit | null>(null)
  const [brandKitLoading, setBrandKitLoading] = useState(true)
  const [colors, setColors] = useState<BrandColors>(DEFAULT_BRAND_COLORS)
  const [brandKitTemplates, setBrandKitTemplates] = useState<BrandKitTemplate[]>([])
  const [guidelines, setGuidelines] = useState('')
  const [avatarUrl, setAvatarUrl] = useState('')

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
        <TabsList className="bg-card p-1 rounded-lg border grid grid-cols-3 w-full max-w-md">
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
        </TabsList>

        {/* Design Templates Tab */}
        <TabsContent value="design-templates" className="space-y-6">
          {/* Action Buttons */}
          <div className="flex items-center justify-end gap-3">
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

          {/* Error State */}
          {error && (
            <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-6">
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
                  key={template.id}
                  id={template.id}
                  name={template.name}
                  inputFieldCount={template.input_field_count}
                  previewUrl={template.preview_url}
                  dimensions={`${template.width}x${template.height}`}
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
      </Tabs>
    </div>
  )
}
