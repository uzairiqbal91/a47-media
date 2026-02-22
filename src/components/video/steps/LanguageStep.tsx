'use client'

import { useState, useMemo } from 'react'
import { Input } from '@/components/ui/input'
import { Loader2, Search, Check, AlertCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { VideoWizardData, HeyGenLocale } from '@/types/video'

interface LanguageStepProps {
  wizardData: VideoWizardData
  updateWizardData: (updates: Partial<VideoWizardData>) => void
  locales: HeyGenLocale[]
  loading: boolean
  error: string | null
}

export function LanguageStep({
  wizardData,
  updateWizardData,
  locales,
  loading,
  error,
}: LanguageStepProps) {
  const [searchTerm, setSearchTerm] = useState('')

  const filteredLocales = useMemo(() => {
    if (!searchTerm) return locales
    const q = searchTerm.toLowerCase()
    return locales.filter(
      (l) =>
        l.locale_name?.toLowerCase().includes(q) ||
        l.language_name?.toLowerCase().includes(q) ||
        l.locale?.toLowerCase().includes(q)
    )
  }, [locales, searchTerm])

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-sm text-muted-foreground">Loading languages...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
        <AlertCircle className="w-8 h-8 text-destructive" />
        <p className="text-sm text-destructive">{error}</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div>
        <h3 className="font-['Saira_Semi_Condensed',sans-serif] font-bold text-lg text-foreground mb-1">
          Select Language
        </h3>
        <p className="text-sm text-muted-foreground">
          Choose the language for your video script and narration
        </p>
      </div>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Search languages..."
          className="pl-9"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[400px] overflow-y-auto">
        {filteredLocales.map((locale) => {
          const selected = wizardData.locale === locale.locale
          return (
            <button
              key={locale.locale}
              onClick={() => updateWizardData({ locale: locale.locale })}
              className={cn(
                'flex items-center justify-between p-3 rounded-lg border-2 text-left transition-all',
                selected
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                  : 'border-border hover:border-primary/50 hover:bg-muted/50'
              )}
            >
              <div>
                <p className="text-sm font-medium text-foreground">
                  {locale.locale_name || locale.language_name}
                </p>
                <p className="text-xs text-muted-foreground">{locale.locale}</p>
              </div>
              {selected && <Check className="w-4 h-4 text-primary flex-shrink-0" />}
            </button>
          )
        })}
      </div>

      {filteredLocales.length === 0 && (
        <p className="text-sm text-muted-foreground text-center py-8">
          No languages match your search
        </p>
      )}
    </div>
  )
}
