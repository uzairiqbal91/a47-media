'use client'

import { useState, useEffect } from 'react'
import { useSearchParams } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { BrandKitColors } from '@/components/brand-kit/BrandKitColors'
import { BrandKitGuidelines } from '@/components/brand-kit/BrandKitGuidelines'
import { BrandKitAvatar } from '@/components/brand-kit/BrandKitAvatar'
import { DEFAULT_BRAND_COLORS } from '@/types/brand-kit'
import type { BrandKit, BrandColors } from '@/types/brand-kit'
import { VoicesHub } from '@/components/voices/VoicesHub'
import { VideoTemplateCatalog } from '@/components/video-templates/VideoTemplateCatalog'
import { createClient } from '@/lib/supabase/client'
import Link from 'next/link'
import { AlertCircle, Loader2, Wand2, CheckCircle2, BookOpen } from 'lucide-react'

const VALID_TABS = ['brand-kit', 'voices', 'video-templates'] as const
type TabValue = typeof VALID_TABS[number]

export default function TemplatesPage() {
  const searchParams = useSearchParams()
  const tabParam = searchParams.get('tab')
  const initialTab: TabValue = (VALID_TABS as readonly string[]).includes(tabParam || '')
    ? (tabParam as TabValue)
    : 'brand-kit'

  // Current user (needed for video templates tab)
  const [userId, setUserId] = useState<string | null>(null)
  useEffect(() => {
    createClient().auth.getUser().then(({ data }) => {
      setUserId(data.user?.id || null)
    })
  }, [])
  const adminIds = (process.env.NEXT_PUBLIC_ADMIN_USER_IDS || '').split(',').map(s => s.trim()).filter(Boolean)
  const isAdmin = Boolean(userId && adminIds.includes(userId))

  // Brand kit state
  const [brandKit, setBrandKit] = useState<BrandKit | null>(null)
  const [brandKitLoading, setBrandKitLoading] = useState(true)
  const [colors, setColors] = useState<BrandColors>(DEFAULT_BRAND_COLORS)
  const [guidelines, setGuidelines] = useState('')
  const [avatarUrl, setAvatarUrl] = useState('')

  // Auto-populate state
  const [isAutoPopulating, setIsAutoPopulating] = useState(false)
  const [autoPopulateMessage, setAutoPopulateMessage] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null)

  // Load brand kit data
  useEffect(() => {
    loadBrandKit()
  }, [])

  const loadBrandKit = async () => {
    setBrandKitLoading(true)
    try {
      const response = await fetch('/api/brand-kit')
      const data = await response.json()
      if (data.success && data.brandKit) {
        setBrandKit(data.brandKit)
        setColors(data.brandKit.colors || DEFAULT_BRAND_COLORS)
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

  // brandKit is loaded into the individual field state above; the object itself is
  // retained for future brand-kit surfaces.
  void brandKit

  return (
    <div className="p-8">
      {/* Header */}
      <div className="flex items-center justify-between mb-8">
        <div>
          <h1 className="text-2xl font-display font-bold text-foreground">Templates</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Manage your brand assets, voices, and video templates.
          </p>
        </div>
      </div>

      {/* Tabs */}
      <Tabs defaultValue={initialTab} className="space-y-6">
        <TabsList className="bg-card p-1 rounded-lg border grid grid-cols-3 w-full max-w-xl">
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
            <VideoTemplateCatalog userId={userId} isAdmin={isAdmin} />
          ) : (
            <div className="flex items-center justify-center h-64">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  )
}
