'use client'

import { useState, useCallback, useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import Link from 'next/link'
import {
  Calendar,
  Sparkles,
  FileText,
  Hash,
  CheckCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  X,
  Plus,
  Lock,
  Bell,
  Share2,
} from 'lucide-react'
import { motion, AnimatePresence } from 'motion/react'
import { cn } from '@/lib/utils'
import { createClient } from '@/lib/supabase/client'
import type { FormatSpec } from '@/types/database'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface LensOption {
  id: string
  name: string
}

interface WizardData {
  // Step 1: Schedule
  schedule_type: 'daily' | 'weekly'
  schedule_time: string
  timezone: string
  schedule_days: number[]

  // Step 2: House Lens
  lens_id: string

  // Step 3: Output Format
  format_spec_id: string

  // Step 4: Topics
  categories: string[]
  keywords: string[]

  // Step 5: Confirm
  name: string
}

export interface ScheduleAutomationWizardProps {
  onComplete?: (data: WizardData) => void
  onCancel?: () => void
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const TIMEZONE_OPTIONS = [
  { value: 'Pacific/Auckland', label: '(UTC+13) Auckland' },
  { value: 'Australia/Sydney', label: '(UTC+11) Sydney' },
  { value: 'Asia/Tokyo', label: '(UTC+9) Tokyo' },
  { value: 'Asia/Shanghai', label: '(UTC+8) Shanghai' },
  { value: 'Asia/Singapore', label: '(UTC+8) Singapore' },
  { value: 'Asia/Kolkata', label: '(UTC+5:30) India' },
  { value: 'Asia/Dubai', label: '(UTC+4) Dubai' },
  { value: 'Europe/Moscow', label: '(UTC+3) Moscow' },
  { value: 'Europe/Istanbul', label: '(UTC+3) Istanbul' },
  { value: 'Europe/Berlin', label: '(UTC+1) Berlin' },
  { value: 'Europe/Paris', label: '(UTC+1) Paris' },
  { value: 'Europe/London', label: '(UTC+0) London' },
  { value: 'UTC', label: '(UTC+0) UTC' },
  { value: 'America/Sao_Paulo', label: '(UTC-3) São Paulo' },
  { value: 'America/New_York', label: '(UTC-5) New York' },
  { value: 'America/Chicago', label: '(UTC-6) Chicago' },
  { value: 'America/Denver', label: '(UTC-7) Denver' },
  { value: 'America/Los_Angeles', label: '(UTC-8) Los Angeles' },
  { value: 'Pacific/Honolulu', label: '(UTC-10) Honolulu' },
]

const DAYS_OF_WEEK = [
  { value: 0, label: 'Sun' },
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
]

const DEFAULT_CATEGORIES = [
  'Politics',
  'Tech',
  'Business',
  'Sports',
  'Health',
  'Science',
  'Entertainment',
  'World',
]

// Generate time options in 5-minute increments
function generateTimeOptions(): string[] {
  const options: string[] = []
  for (let h = 0; h < 24; h++) {
    for (let m = 0; m < 60; m += 5) {
      options.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`)
    }
  }
  return options
}

const TIME_OPTIONS = generateTimeOptions()

function getBrowserTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    return TIMEZONE_OPTIONS.some(o => o.value === tz) ? tz : 'UTC'
  } catch {
    return 'UTC'
  }
}

function formatTimeTo12h(time24: string): string {
  const [hStr, mStr] = time24.split(':')
  const h = parseInt(hStr, 10)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const displayH = h % 12 || 12
  return `${displayH}:${mStr} ${ampm}`
}

const STEPS = [
  { label: 'Schedule', icon: Calendar },
  { label: 'Lens', icon: Sparkles },
  { label: 'Format', icon: FileText },
  { label: 'Topics', icon: Hash },
  { label: 'Confirm', icon: CheckCircle },
] as const

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function ScheduleAutomationWizard({ onComplete, onCancel }: ScheduleAutomationWizardProps) {
  const [currentStep, setCurrentStep] = useState(0)
  const [maxStepReached, setMaxStepReached] = useState(0)

  const [wizardData, setWizardData] = useState<WizardData>({
    schedule_type: 'daily',
    schedule_time: '09:00',
    timezone: getBrowserTimezone(),
    schedule_days: [],
    lens_id: '',
    format_spec_id: '',
    categories: [],
    keywords: [],
    name: '',
  })

  const [keywordInput, setKeywordInput] = useState('')

  // Data from DB
  const [lenses, setLenses] = useState<LensOption[]>([])
  const [formatSpecs, setFormatSpecs] = useState<FormatSpec[]>([])
  const [loadingLenses, setLoadingLenses] = useState(true)
  const [loadingFormats, setLoadingFormats] = useState(true)

  // Fetch lenses and format specs on mount
  useEffect(() => {
    const supabase = createClient()

    async function fetchLenses() {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) return

      // Only show lenses that have a definitive version
      const { data } = await supabase
        .from('lenses')
        .select(`
          id,
          name,
          lens_versions!inner (
            id
          )
        `)
        .eq('publisher_id', user.id)
        .eq('lens_versions.is_current', true)
        .eq('lens_versions.is_definitive', true)

      setLenses(data?.map(l => ({ id: l.id, name: l.name })) || [])
      setLoadingLenses(false)
    }

    async function fetchFormatSpecs() {
      const { data } = await supabase
        .from('format_specs')
        .select('*')
        .eq('is_active', true)
        .order('format')

      setFormatSpecs(data || [])
      setLoadingFormats(false)
    }

    fetchLenses()
    fetchFormatSpecs()
  }, [])

  // --- Updaters ---

  const updateField = useCallback(<K extends keyof WizardData>(key: K, value: WizardData[K]) => {
    setWizardData(prev => ({ ...prev, [key]: value }))
  }, [])

  const toggleDay = useCallback((day: number) => {
    setWizardData(prev => ({
      ...prev,
      schedule_days: prev.schedule_days.includes(day)
        ? prev.schedule_days.filter(d => d !== day)
        : [...prev.schedule_days, day],
    }))
  }, [])

  const toggleCategory = useCallback((cat: string) => {
    setWizardData(prev => ({
      ...prev,
      categories: prev.categories.includes(cat)
        ? prev.categories.filter(c => c !== cat)
        : [...prev.categories, cat],
    }))
  }, [])

  const addKeyword = useCallback(() => {
    const kw = keywordInput.trim()
    if (kw && !wizardData.keywords.includes(kw)) {
      setWizardData(prev => ({ ...prev, keywords: [...prev.keywords, kw] }))
      setKeywordInput('')
    }
  }, [keywordInput, wizardData.keywords])

  const removeKeyword = useCallback((kw: string) => {
    setWizardData(prev => ({ ...prev, keywords: prev.keywords.filter(k => k !== kw) }))
  }, [])

  // --- Auto-generate name ---

  const getAutoName = useCallback(() => {
    const format = formatSpecs.find(f => f.id === wizardData.format_spec_id)
    const lens = lenses.find(l => l.id === wizardData.lens_id)
    const formatLabel = format?.spec_name || 'Content'
    const lensLabel = lens?.name || 'Lens'

    if (wizardData.schedule_type === 'weekly') {
      const dayLabels = DAYS_OF_WEEK
        .filter(d => wizardData.schedule_days.includes(d.value))
        .map(d => d.label)
      return `Weekly ${formatLabel} — ${lensLabel} (${dayLabels.join(', ')})`
    }
    return `Daily ${formatLabel} — ${lensLabel}`
  }, [wizardData, formatSpecs, lenses])

  // --- Validation ---

  const isStepValid = useCallback(
    (step: number): boolean => {
      switch (step) {
        case 0: {
          if (!wizardData.schedule_time) return false
          if (wizardData.schedule_type === 'weekly' && wizardData.schedule_days.length === 0) return false
          return true
        }
        case 1:
          return !!wizardData.lens_id
        case 2:
          return !!wizardData.format_spec_id
        case 3:
          return true // topics are optional
        case 4:
          return true // confirm is always valid
        default:
          return true
      }
    },
    [wizardData]
  )

  // --- Navigation ---

  const goNext = useCallback(() => {
    if (currentStep >= STEPS.length - 1) return
    const next = currentStep + 1
    setCurrentStep(next)
    setMaxStepReached(prev => Math.max(prev, next))

    // Auto-fill name when reaching confirm step
    if (next === STEPS.length - 1 && !wizardData.name) {
      setWizardData(prev => ({ ...prev, name: getAutoName() }))
    }
  }, [currentStep, wizardData.name, getAutoName])

  const goPrev = useCallback(() => {
    if (currentStep <= 0) return
    setCurrentStep(currentStep - 1)
  }, [currentStep])

  const goToStep = useCallback(
    (step: number) => {
      if (step <= maxStepReached && step >= 0 && step < STEPS.length) {
        setCurrentStep(step)
      }
    },
    [maxStepReached]
  )

  // --- Step Indicator ---

  const renderStepIndicator = () => (
    <div className="mb-8">
      <div className="relative flex items-center justify-between">
        <div className="absolute top-5 left-0 right-0 h-0.5 bg-border" />
        <div
          className="absolute top-5 left-0 h-0.5 bg-primary transition-all duration-500"
          style={{ width: `${(currentStep / (STEPS.length - 1)) * 100}%` }}
        />
        {STEPS.map((step, idx) => {
          const isCompleted = idx < currentStep
          const isCurrent = idx === currentStep
          const isClickable = idx <= maxStepReached
          return (
            <button
              key={step.label}
              type="button"
              onClick={() => goToStep(idx)}
              disabled={!isClickable}
              className={cn(
                'relative z-10 flex flex-col items-center gap-1.5 transition-all duration-300',
                isClickable ? 'cursor-pointer' : 'cursor-default'
              )}
            >
              <div
                className={cn(
                  'flex items-center justify-center w-10 h-10 rounded-full border-2 transition-all duration-300',
                  isCompleted && 'bg-secondary border-secondary text-white',
                  isCurrent && 'bg-primary border-primary text-white scale-110 shadow-lg',
                  !isCompleted && !isCurrent && 'bg-muted border-border text-muted-foreground'
                )}
              >
                {isCompleted ? <Check className="w-4 h-4" /> : <step.icon className="w-4 h-4" />}
              </div>
              <span
                className={cn(
                  "text-[10px] font-medium font-['Montserrat',sans-serif] hidden sm:block",
                  isCurrent ? 'text-foreground' : 'text-muted-foreground'
                )}
              >
                {step.label}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )

  // --- Step 1: Schedule ---

  const renderScheduleStep = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
          Schedule Setup
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Configure when your automation should run.
        </p>
      </div>

      {/* Schedule Type */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-3 block">Frequency</Label>
        <div className="grid grid-cols-2 gap-3">
          {(['daily', 'weekly'] as const).map(type => (
            <button
              key={type}
              type="button"
              onClick={() => updateField('schedule_type', type)}
              className={cn(
                'rounded-lg border p-3 text-left transition-all duration-300',
                wizardData.schedule_type === type
                  ? 'border-primary bg-primary/5 ring-1 ring-primary'
                  : 'border-border bg-card hover:border-foreground/20'
              )}
            >
              <span className="block text-sm font-semibold text-foreground capitalize">{type}</span>
              <span className="block text-xs text-muted-foreground mt-0.5">
                {type === 'daily' ? 'Runs every day' : 'Runs on selected days'}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Day of Week (weekly only) */}
      {wizardData.schedule_type === 'weekly' && (
        <div>
          <Label className="text-sm font-semibold text-foreground mb-3 block">Days of Week</Label>
          <div className="flex flex-wrap gap-2">
            {DAYS_OF_WEEK.map(day => {
              const active = wizardData.schedule_days.includes(day.value)
              return (
                <button
                  key={day.value}
                  type="button"
                  onClick={() => toggleDay(day.value)}
                  className={cn(
                    'w-12 h-10 rounded-lg text-sm font-medium transition-all duration-300',
                    active
                      ? 'bg-primary text-white shadow-md'
                      : 'bg-muted text-muted-foreground hover:bg-muted/80'
                  )}
                >
                  {day.label}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Time & Timezone */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Label className="text-sm font-semibold text-foreground mb-2 block">Time</Label>
          <select
            value={wizardData.schedule_time}
            onChange={e => updateField('schedule_time', e.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {TIME_OPTIONS.map(t => (
              <option key={t} value={t}>{formatTimeTo12h(t)}</option>
            ))}
          </select>
        </div>
        <div>
          <Label className="text-sm font-semibold text-foreground mb-2 block">Timezone</Label>
          <select
            value={wizardData.timezone}
            onChange={e => updateField('timezone', e.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {TIMEZONE_OPTIONS.map(tz => (
              <option key={tz.value} value={tz.value}>{tz.label}</option>
            ))}
          </select>
        </div>
      </div>
    </div>
  )

  // --- Step 2: House Lens ---

  const renderLensStep = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
          House Lens
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Select the brand voice filter for your automated content.
        </p>
      </div>

      {loadingLenses ? (
        <div className="py-12 text-center">
          <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-muted-foreground">Loading lenses...</p>
        </div>
      ) : lenses.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-muted/50 p-8 text-center">
          <Sparkles className="w-8 h-8 text-muted-foreground mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-foreground mb-1">No House Lenses found</h3>
          <p className="text-sm text-muted-foreground mb-4">
            Create a House Lens first to define your brand voice.
          </p>
          <Link href="/dashboard/lens">
            <Button variant="outline" size="sm">
              Go to House Lens Builder
            </Button>
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {lenses.map(lens => {
            const selected = wizardData.lens_id === lens.id
            return (
              <button
                key={lens.id}
                type="button"
                onClick={() => updateField('lens_id', lens.id)}
                className={cn(
                  'relative rounded-lg border p-4 text-left transition-all duration-300',
                  selected
                    ? 'border-primary bg-primary/5 ring-1 ring-primary'
                    : 'border-border bg-card hover:border-foreground/20'
                )}
              >
                {selected && (
                  <div className="absolute top-3 right-3 w-5 h-5 rounded-full bg-primary flex items-center justify-center">
                    <Check className="w-3 h-3 text-white" />
                  </div>
                )}
                <div className="flex items-center gap-3">
                  <div className={cn(
                    'w-8 h-8 rounded-lg flex items-center justify-center',
                    selected ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
                  )}>
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <span className="text-sm font-semibold text-foreground">{lens.name}</span>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )

  // --- Step 3: Output Format ---

  const renderFormatStep = () => {
    const groupedFormats = formatSpecs.reduce((acc, spec) => {
      if (!acc[spec.format]) acc[spec.format] = []
      acc[spec.format].push(spec)
      return acc
    }, {} as Record<string, FormatSpec[]>)

    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
            Output Format
          </h2>
          <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
            Select the content format to generate.
          </p>
        </div>

        {loadingFormats ? (
          <div className="py-12 text-center">
            <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-3" />
            <p className="text-sm text-muted-foreground">Loading formats...</p>
          </div>
        ) : (
          <div className="space-y-4">
            {Object.entries(groupedFormats).map(([format, specs]) => (
              <div key={format}>
                <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2 block">
                  {format}
                </Label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {specs.map(spec => {
                    const selected = wizardData.format_spec_id === spec.id
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        onClick={() => updateField('format_spec_id', spec.id)}
                        className={cn(
                          'relative rounded-lg border p-4 text-left transition-all duration-300',
                          selected
                            ? 'border-primary bg-primary/5 ring-1 ring-primary'
                            : 'border-border bg-card hover:border-foreground/20'
                        )}
                      >
                        {selected && (
                          <div className="absolute top-3 right-3 w-5 h-5 rounded-full bg-primary flex items-center justify-center">
                            <Check className="w-3 h-3 text-white" />
                          </div>
                        )}
                        <span className="text-sm font-semibold text-foreground">{spec.spec_name}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  // --- Step 4: Topics ---

  const renderTopicsStep = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
          Topics
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Optionally filter which stories the automation should focus on. Leave empty to match any article.
        </p>
      </div>

      {/* Categories */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-3 block">Categories</Label>
        <div className="flex flex-wrap gap-2">
          {DEFAULT_CATEGORIES.map(cat => {
            const active = wizardData.categories.includes(cat)
            return (
              <button
                key={cat}
                type="button"
                onClick={() => toggleCategory(cat)}
                className={cn(
                  'px-4 py-2 rounded-full text-sm font-medium transition-all duration-300',
                  active
                    ? 'bg-primary text-white shadow-md'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
                )}
              >
                {cat}
              </button>
            )
          })}
        </div>
      </div>

      {/* Keywords */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-2 block">Keywords</Label>
        <div className="flex gap-2">
          <Input
            value={keywordInput}
            onChange={e => setKeywordInput(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addKeyword()
              }
            }}
            placeholder="Add a keyword..."
            className="flex-1"
          />
          <Button type="button" variant="outline" onClick={addKeyword} disabled={!keywordInput.trim()}>
            <Plus className="w-4 h-4" />
          </Button>
        </div>
        {wizardData.keywords.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
            {wizardData.keywords.map(kw => (
              <span
                key={kw}
                className="inline-flex items-center gap-1.5 pl-3 pr-2 py-1.5 bg-primary/10 text-primary rounded-full text-sm font-medium"
              >
                {kw}
                <button
                  type="button"
                  onClick={() => removeKeyword(kw)}
                  className="hover:bg-primary/20 rounded-full p-0.5 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {(wizardData.categories.length > 0 || wizardData.keywords.length > 0) && (
        <div className="rounded-lg border bg-muted/50 p-3">
          <p className="text-xs text-muted-foreground">
            {wizardData.categories.length + wizardData.keywords.length} filter
            {wizardData.categories.length + wizardData.keywords.length !== 1 ? 's' : ''} selected
          </p>
        </div>
      )}
    </div>
  )

  // --- Step 5: Confirm ---

  const renderConfirmStep = () => {
    const selectedLens = lenses.find(l => l.id === wizardData.lens_id)
    const selectedFormat = formatSpecs.find(f => f.id === wizardData.format_spec_id)
    const tzLabel = TIMEZONE_OPTIONS.find(t => t.value === wizardData.timezone)?.label || wizardData.timezone
    const allFilters = [...wizardData.categories, ...wizardData.keywords]

    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
            Confirm Automation
          </h2>
          <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
            Review your settings and give your automation a name.
          </p>
        </div>

        {/* Editable Name */}
        <div>
          <Label className="text-sm font-semibold text-foreground mb-2 block">Automation Name</Label>
          <Input
            value={wizardData.name}
            onChange={e => updateField('name', e.target.value)}
            placeholder="e.g., Daily Tech Digest"
          />
        </div>

        {/* Summary */}
        <div className="rounded-xl border bg-card divide-y divide-border">
          {/* Schedule */}
          <div className="p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Schedule
            </h3>
            <p className="text-sm text-foreground">
              {wizardData.schedule_type === 'weekly' ? 'Weekly' : 'Daily'} at{' '}
              {formatTimeTo12h(wizardData.schedule_time)} ({tzLabel})
            </p>
            {wizardData.schedule_type === 'weekly' && wizardData.schedule_days.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {DAYS_OF_WEEK.filter(d => wizardData.schedule_days.includes(d.value)).map(d => d.label).join(', ')}
              </p>
            )}
          </div>

          {/* House Lens */}
          <div className="p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              House Lens
            </h3>
            <p className="text-sm text-foreground">{selectedLens?.name || '—'}</p>
          </div>

          {/* Output Format */}
          <div className="p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Output Format
            </h3>
            <p className="text-sm text-foreground">{selectedFormat?.spec_name || '—'}</p>
          </div>

          {/* Topics */}
          <div className="p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Topics
            </h3>
            {allFilters.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {allFilters.map(f => (
                  <Badge key={f} variant="outline">{f}</Badge>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">All articles (no filter)</p>
            )}
          </div>
        </div>

        {/* Coming Soon */}
        <div>
          <Label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 block">
            Coming Soon
          </Label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-lg border border-dashed bg-muted/30 p-4 opacity-60">
              <div className="flex items-center gap-2 mb-1">
                <Share2 className="w-4 h-4 text-muted-foreground" />
                <span className="text-sm font-semibold text-muted-foreground">Platforms</span>
                <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                  <Lock className="w-2.5 h-2.5 mr-0.5" />
                  Soon
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">Auto-distribute to social platforms</p>
            </div>
            <div className="rounded-lg border border-dashed bg-muted/30 p-4 opacity-60">
              <div className="flex items-center gap-2 mb-1">
                <Bell className="w-4 h-4 text-muted-foreground" />
                <span className="text-sm font-semibold text-muted-foreground">Notifications</span>
                <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                  <Lock className="w-2.5 h-2.5 mr-0.5" />
                  Soon
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">Custom alerts and approval workflows</p>
            </div>
          </div>
        </div>
      </div>
    )
  }

  // --- Render current step ---

  const renderStepContent = () => {
    switch (currentStep) {
      case 0: return renderScheduleStep()
      case 1: return renderLensStep()
      case 2: return renderFormatStep()
      case 3: return renderTopicsStep()
      case 4: return renderConfirmStep()
      default: return null
    }
  }

  // --- Navigation ---

  const renderNavigation = () => {
    const isConfirmStep = currentStep === STEPS.length - 1

    return (
      <div className="flex items-center justify-between pt-6 border-t mt-6">
        {currentStep > 0 ? (
          <Button type="button" variant="outline" onClick={goPrev} className="gap-2">
            <ChevronLeft className="w-4 h-4" />
            Previous
          </Button>
        ) : (
          <Button type="button" variant="ghost" onClick={onCancel} className="text-muted-foreground">
            Cancel
          </Button>
        )}

        <span className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          {currentStep + 1} of {STEPS.length}
        </span>

        {isConfirmStep ? (
          <Button
            type="button"
            onClick={() => {
              const finalData = {
                ...wizardData,
                name: wizardData.name.trim() || getAutoName(),
              }
              onComplete?.(finalData)
            }}
            disabled={!wizardData.name.trim() && !getAutoName()}
            className="gap-2 bg-primary hover:bg-primary/90 text-white px-6"
          >
            <CheckCircle className="w-4 h-4" />
            Create Automation
          </Button>
        ) : (
          <Button
            type="button"
            onClick={goNext}
            disabled={!isStepValid(currentStep)}
            className="gap-2 bg-primary hover:bg-primary/90 text-white"
          >
            Next
            <ChevronRight className="w-4 h-4" />
          </Button>
        )}
      </div>
    )
  }

  // --- Main ---

  return (
    <div className="w-full max-w-2xl mx-auto font-['Montserrat',sans-serif]">
      {renderStepIndicator()}
      <AnimatePresence mode="wait">
        <motion.div
          key={currentStep}
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -20 }}
          transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
        >
          {renderStepContent()}
        </motion.div>
      </AnimatePresence>
      {renderNavigation()}
    </div>
  )
}
