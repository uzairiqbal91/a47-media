'use client'

import { useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Label } from '@/components/ui/label'
import {
  Calendar,
  FileText,
  Eye as LensIcon,
  Hash,
  CheckCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Video,
  Headphones,
  Type,
  Image,
  X,
  Plus,
  AlertCircle,
  Loader2,
} from 'lucide-react'
import { motion, AnimatePresence } from 'motion/react'
import { cn } from '@/lib/utils'
import type {
  FormatSpec,
  ScheduleType,
  SelectionCriteria,
  TrendingVelocityFilter,
  RecencyHours,
} from '@/types/database'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AutomationWizardData {
  name: string
  scheduleType: ScheduleType
  scheduleTime?: string // HH:MM (for daily)
  timezone: string
  formatSpecId: string
  lensId: string
  selectionCriteria: SelectionCriteria
}

interface ScheduleAutomationWizardProps {
  formatSpecs: FormatSpec[]
  lenses: Array<{ id: string; name: string }>
  categories: string[]
  onComplete?: (data: AutomationWizardData) => Promise<void>
  onCancel?: () => void
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

type FormatCategory = 'graphic' | 'audio' | 'text' | 'video'

const FORMAT_CATEGORIES: {
  value: FormatCategory
  label: string
  description: string
  icon: typeof Video
}[] = [
  { value: 'graphic', label: 'Graphics', description: 'Carousels, infographics, and cards', icon: Image },
  { value: 'audio', label: 'Audio', description: 'Podcast-style audio narratives', icon: Headphones },
  { value: 'text', label: 'Text', description: 'Articles, summaries, and threads', icon: Type },
  { value: 'video', label: 'Video', description: 'AI-generated video scripts and clips', icon: Video },
]

const TIMEZONE_OPTIONS = [
  { value: 'Pacific/Auckland', label: '(UTC+13) Auckland' },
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

const VELOCITY_OPTIONS: { value: TrendingVelocityFilter; label: string }[] = [
  { value: 'low', label: 'Low (include all)' },
  { value: 'medium', label: 'Medium or higher' },
  { value: 'high', label: 'High only' },
]

const RECENCY_OPTIONS: { value: RecencyHours; label: string }[] = [
  { value: 6, label: 'Last 6 hours' },
  { value: 12, label: 'Last 12 hours' },
  { value: 24, label: 'Last 24 hours' },
  { value: 48, label: 'Last 48 hours' },
]

const STEPS = [
  { label: 'Schedule', icon: Calendar },
  { label: 'Format', icon: FileText },
  { label: 'House Lens', icon: LensIcon },
  { label: 'Topics', icon: Hash },
  { label: 'Confirm', icon: CheckCircle },
] as const

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

/** Detect user's IANA timezone, falling back to UTC */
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

function getTimezoneLabel(tz: string): string {
  const found = TIMEZONE_OPTIONS.find((t) => t.value === tz)
  return found ? found.label : tz
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function ScheduleAutomationWizard({
  formatSpecs,
  lenses,
  categories,
  onComplete,
  onCancel,
}: ScheduleAutomationWizardProps) {
  const [currentStep, setCurrentStep] = useState(0)
  const [maxStepReached, setMaxStepReached] = useState(0)

  // Wizard data state
  const [name, setName] = useState('')
  const [scheduleType, setScheduleType] = useState<ScheduleType>('daily')
  const [scheduleTime, setScheduleTime] = useState('09:00')
  const [timezone, setTimezone] = useState(getBrowserTimezone)

  // Format selection: two-level (category → specific spec)
  const [selectedCategory, setSelectedCategory] = useState<FormatCategory | null>(null)
  const [formatSpecId, setFormatSpecId] = useState('')

  // Lens selection
  const [lensId, setLensId] = useState('')

  // Selection criteria
  const [selectedCategories, setSelectedCategories] = useState<string[]>([])
  const [keywords, setKeywords] = useState<string[]>([])
  const [keywordInput, setKeywordInput] = useState('')
  const [minVelocity, setMinVelocity] = useState<TrendingVelocityFilter>('low')
  const [recencyHours, setRecencyHours] = useState<RecencyHours>(24)

  // Confirm step state
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  // --- Helpers ---

  const handleAddKeyword = useCallback(() => {
    const keyword = keywordInput.trim()
    if (keyword && !keywords.includes(keyword)) {
      setKeywords(prev => [...prev, keyword])
      setKeywordInput('')
    }
  }, [keywordInput, keywords])

  const handleRemoveKeyword = useCallback((keyword: string) => {
    setKeywords(prev => prev.filter(k => k !== keyword))
  }, [])

  const handleCategoryToggle = useCallback((category: string) => {
    setSelectedCategories(prev =>
      prev.includes(category)
        ? prev.filter(c => c !== category)
        : [...prev, category]
    )
  }, [])

  // Group format specs by type
  const specsForCategory = selectedCategory
    ? formatSpecs.filter(s => s.format === selectedCategory && s.is_active)
    : []

  // --- Validation ---

  const isStepValid = useCallback(
    (step: number): boolean => {
      switch (step) {
        case 0: // Schedule
          return name.trim().length > 0
        case 1: // Format
          return formatSpecId !== ''
        case 2: // House Lens
          return lensId !== ''
        case 3: // Topics — at least one category or keyword
          return selectedCategories.length > 0 || keywords.length > 0
        case 4: // Confirm — always valid (button handles submission)
          return true
        default:
          return true
      }
    },
    [name, formatSpecId, lensId, selectedCategories, keywords]
  )

  // --- Navigation ---

  const goNext = useCallback(() => {
    if (currentStep >= STEPS.length - 1) return
    const next = currentStep + 1
    setCurrentStep(next)
    setMaxStepReached((prev) => Math.max(prev, next))
  }, [currentStep])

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

  // --- Submit ---

  const handleSubmit = useCallback(async () => {
    if (!onComplete) return
    setIsSubmitting(true)
    setSubmitError(null)

    const data: AutomationWizardData = {
      name: name.trim(),
      scheduleType,
      scheduleTime: scheduleType === 'daily' ? scheduleTime : undefined,
      timezone,
      formatSpecId,
      lensId,
      selectionCriteria: {
        categories: selectedCategories.length > 0 ? selectedCategories : undefined,
        keywords: keywords.length > 0 ? keywords : undefined,
        min_trending_velocity: minVelocity !== 'low' ? minVelocity : undefined,
        recency_hours: recencyHours,
      },
    }

    try {
      await onComplete(data)
    } catch (err: any) {
      setSubmitError(err.message || 'Failed to create automation')
    } finally {
      setIsSubmitting(false)
    }
  }, [
    onComplete, name, scheduleType, scheduleTime, timezone,
    formatSpecId, lensId, selectedCategories, keywords, minVelocity, recencyHours,
  ])

  // --- Step indicator ---

  const renderStepIndicator = () => (
    <div className="mb-8">
      <div className="relative flex items-center justify-between">
        {/* Connector line */}
        <div className="absolute top-5 left-0 right-0 h-0.5 bg-border" />
        <div
          className="absolute top-5 left-0 h-0.5 bg-primary transition-all duration-500"
          style={{
            width: `${(currentStep / (STEPS.length - 1)) * 100}%`,
          }}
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
                {isCompleted ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <step.icon className="w-4 h-4" />
                )}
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

  // --- Step 0: Schedule ---

  const renderScheduleStep = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
          Schedule Setup
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Name your automation and configure when it should run.
        </p>
      </div>

      {/* Name */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-2 block">Automation Name</Label>
        <Input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g., Daily Tech Digest"
        />
      </div>

      {/* Schedule Type */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-3 block">Frequency</Label>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={() => setScheduleType('hourly')}
            className={cn(
              'flex-1 rounded-lg border p-3 text-left transition-all duration-300',
              scheduleType === 'hourly'
                ? 'border-primary bg-primary/5 ring-1 ring-primary'
                : 'border-border bg-card hover:border-foreground/20'
            )}
          >
            <span className="block text-sm font-semibold text-foreground">Hourly</span>
            <span className="block text-xs text-muted-foreground mt-0.5">Runs every hour</span>
          </button>
          <button
            type="button"
            onClick={() => setScheduleType('daily')}
            className={cn(
              'flex-1 rounded-lg border p-3 text-left transition-all duration-300',
              scheduleType === 'daily'
                ? 'border-primary bg-primary/5 ring-1 ring-primary'
                : 'border-border bg-card hover:border-foreground/20'
            )}
          >
            <span className="block text-sm font-semibold text-foreground">Daily</span>
            <span className="block text-xs text-muted-foreground mt-0.5">Runs once a day</span>
          </button>
        </div>
      </div>

      {/* Time + Timezone (shown for daily) */}
      {scheduleType === 'daily' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <Label className="text-sm font-semibold text-foreground mb-2 block">Run Time</Label>
            <Input
              type="time"
              value={scheduleTime}
              onChange={(e) => setScheduleTime(e.target.value)}
            />
          </div>
          <div>
            <Label className="text-sm font-semibold text-foreground mb-2 block">Timezone</Label>
            <select
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {TIMEZONE_OPTIONS.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}
    </div>
  )

  // --- Step 1: Format (two-level) ---

  const renderFormatStep = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
          Output Format
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Choose a content category, then select a specific format.
        </p>
      </div>

      {/* Level 1: Category cards */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-3 block">Category</Label>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {FORMAT_CATEGORIES.map((cat) => {
            const isSelected = selectedCategory === cat.value
            const hasSpecs = formatSpecs.some(s => s.format === cat.value && s.is_active)
            const IconComp = cat.icon
            return (
              <button
                key={cat.value}
                type="button"
                disabled={!hasSpecs}
                onClick={() => {
                  setSelectedCategory(cat.value)
                  setFormatSpecId('') // reset specific selection
                }}
                className={cn(
                  'rounded-xl border p-4 text-left transition-all duration-300',
                  isSelected
                    ? 'border-primary bg-primary/5 ring-1 ring-primary shadow-md'
                    : hasSpecs
                    ? 'border-border bg-card hover:border-foreground/20 hover:shadow-sm'
                    : 'border-border bg-muted/50 opacity-50 cursor-not-allowed'
                )}
              >
                <div
                  className={cn(
                    'w-8 h-8 rounded-lg flex items-center justify-center mb-2',
                    isSelected ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
                  )}
                >
                  <IconComp className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-foreground">{cat.label}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">{cat.description}</p>
              </button>
            )
          })}
        </div>
      </div>

      {/* Level 2: Specific format specs */}
      {selectedCategory && (
        <div>
          <Label className="text-sm font-semibold text-foreground mb-3 block">
            Select Format
          </Label>
          {specsForCategory.length === 0 ? (
            <p className="text-sm text-muted-foreground italic">
              No active formats available for this category.
            </p>
          ) : (
            <div className="space-y-2">
              {specsForCategory.map((spec) => {
                const isSelected = formatSpecId === spec.id
                return (
                  <button
                    key={spec.id}
                    type="button"
                    onClick={() => setFormatSpecId(spec.id)}
                    className={cn(
                      'w-full rounded-lg border p-4 text-left transition-all duration-300',
                      isSelected
                        ? 'border-primary bg-primary/5 ring-1 ring-primary'
                        : 'border-border bg-card hover:border-foreground/20'
                    )}
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={cn(
                          'w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all duration-300',
                          isSelected ? 'border-primary bg-primary' : 'border-border'
                        )}
                      >
                        {isSelected && <div className="w-2 h-2 rounded-full bg-white" />}
                      </div>
                      <span className="text-sm font-semibold text-foreground">{spec.spec_name}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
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
          Select a brand voice to apply to generated content.
        </p>
      </div>

      {lenses.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-muted/50 p-8 text-center">
          <LensIcon className="w-8 h-8 text-muted-foreground mx-auto mb-3" />
          <p className="text-sm font-semibold text-foreground mb-1">No House Lenses found</p>
          <p className="text-xs text-muted-foreground mb-4">
            Create a House Lens first to define your brand voice.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => window.open('/dashboard/lens', '_blank')}
          >
            Open Lens Builder
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {lenses.map((lens) => {
            const isSelected = lensId === lens.id
            return (
              <button
                key={lens.id}
                type="button"
                onClick={() => setLensId(lens.id)}
                className={cn(
                  'w-full rounded-lg border p-4 text-left transition-all duration-300',
                  isSelected
                    ? 'border-primary bg-primary/5 ring-1 ring-primary'
                    : 'border-border bg-card hover:border-foreground/20'
                )}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={cn(
                      'w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all duration-300',
                      isSelected ? 'border-primary bg-primary' : 'border-border'
                    )}
                  >
                    {isSelected && <div className="w-2 h-2 rounded-full bg-white" />}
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

  // --- Step 3: Topics ---

  const renderTopicsStep = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
          Story Selection Criteria
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Define what types of stories should trigger this automation.
        </p>
      </div>

      {/* Category pills */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-3 block">Categories</Label>
        <div className="flex flex-wrap gap-2">
          {categories.map((category) => {
            const active = selectedCategories.includes(category)
            return (
              <button
                key={category}
                type="button"
                onClick={() => handleCategoryToggle(category)}
                className={cn(
                  'px-4 py-2 rounded-full text-sm font-medium transition-all duration-300',
                  active
                    ? 'bg-primary text-white shadow-md'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
                )}
              >
                {category}
              </button>
            )
          })}
          {categories.length === 0 && (
            <p className="text-sm text-muted-foreground italic">No categories available</p>
          )}
        </div>
      </div>

      {/* Keywords */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-2 block">Keywords</Label>
        <div className="flex gap-2">
          <Input
            value={keywordInput}
            onChange={(e) => setKeywordInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleAddKeyword()
              }
            }}
            placeholder="Add a keyword..."
            className="flex-1"
          />
          <Button
            type="button"
            variant="outline"
            onClick={handleAddKeyword}
            disabled={!keywordInput.trim()}
          >
            <Plus className="w-4 h-4" />
          </Button>
        </div>

        {keywords.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
            {keywords.map((keyword) => (
              <span
                key={keyword}
                className="inline-flex items-center gap-1.5 pl-3 pr-2 py-1.5 bg-primary/10 text-primary rounded-full text-sm font-medium"
              >
                {keyword}
                <button
                  type="button"
                  onClick={() => handleRemoveKeyword(keyword)}
                  className="hover:bg-primary/20 rounded-full p-0.5 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Trending Velocity */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-2 block">
          Minimum Trending Velocity
        </Label>
        <select
          value={minVelocity}
          onChange={(e) => setMinVelocity(e.target.value as TrendingVelocityFilter)}
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {VELOCITY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>

      {/* Recency */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-2 block">
          Only consider stories from
        </Label>
        <select
          value={recencyHours}
          onChange={(e) => setRecencyHours(parseInt(e.target.value) as RecencyHours)}
          className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          {RECENCY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>
      </div>
    </div>
  )

  // --- Step 4: Confirm ---

  const renderConfirmStep = () => {
    const selectedSpec = formatSpecs.find(s => s.id === formatSpecId)
    const selectedLens = lenses.find(l => l.id === lensId)
    const allTopics = [...selectedCategories, ...keywords]

    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
            Confirm Automation
          </h2>
          <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
            Review all settings and create your automation.
          </p>
        </div>

        {/* Error banner */}
        {submitError && (
          <div className="p-4 rounded-lg border border-destructive/20 bg-destructive/5 text-destructive">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <p className="text-sm font-medium">{submitError}</p>
            </div>
          </div>
        )}

        <div className="rounded-xl border bg-card p-6 space-y-5">
          {/* Name */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Name
            </h3>
            <p className="text-sm text-foreground font-semibold">{name}</p>
          </div>

          {/* Schedule */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Schedule
            </h3>
            <p className="text-sm text-foreground">
              {scheduleType === 'hourly'
                ? 'Every hour'
                : `Daily at ${formatTimeTo12h(scheduleTime)} (${getTimezoneLabel(timezone)})`}
            </p>
          </div>

          {/* Format */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Output Format
            </h3>
            <div className="flex flex-wrap gap-2">
              {selectedSpec && (
                <Badge variant="secondary">
                  {selectedSpec.spec_name}
                </Badge>
              )}
            </div>
          </div>

          {/* House Lens */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              House Lens
            </h3>
            <p className="text-sm text-foreground">{selectedLens?.name || '-'}</p>
          </div>

          {/* Topics */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Story Criteria
            </h3>
            {allTopics.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {selectedCategories.map((t) => (
                  <Badge key={t} variant="outline">{t}</Badge>
                ))}
                {keywords.map((k) => (
                  <Badge key={k} variant="secondary">{k}</Badge>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">None selected</p>
            )}
            <div className="flex gap-4 mt-2 text-xs text-muted-foreground">
              <span>
                Velocity: {VELOCITY_OPTIONS.find(v => v.value === minVelocity)?.label}
              </span>
              <span>
                Recency: {RECENCY_OPTIONS.find(r => r.value === recencyHours)?.label}
              </span>
            </div>
          </div>
        </div>

        {/* Create button */}
        <Button
          type="button"
          onClick={handleSubmit}
          disabled={isSubmitting}
          className="w-full gap-2 bg-primary hover:bg-primary/90 text-white"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              Creating Automation...
            </>
          ) : (
            <>
              <CheckCircle className="w-4 h-4" />
              Create Automation
            </>
          )}
        </Button>
      </div>
    )
  }

  // --- Render current step ---

  const renderStepContent = () => {
    switch (currentStep) {
      case 0:
        return renderScheduleStep()
      case 1:
        return renderFormatStep()
      case 2:
        return renderLensStep()
      case 3:
        return renderTopicsStep()
      case 4:
        return renderConfirmStep()
      default:
        return null
    }
  }

  // --- Footer navigation ---

  const renderNavigation = () => {
    // Confirm step has its own submit button
    if (currentStep === STEPS.length - 1) {
      return (
        <div className="flex items-center justify-between pt-6 border-t mt-6">
          <Button type="button" variant="outline" onClick={goPrev} className="gap-2">
            <ChevronLeft className="w-4 h-4" />
            Previous
          </Button>
          <span className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
            {currentStep + 1} of {STEPS.length}
          </span>
          <div className="w-[88px]" /> {/* Spacer for alignment */}
        </div>
      )
    }

    return (
      <div className="flex items-center justify-between pt-6 border-t mt-6">
        {/* Previous / Cancel */}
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

        {/* Step counter */}
        <span className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          {currentStep + 1} of {STEPS.length}
        </span>

        {/* Next */}
        <Button
          type="button"
          onClick={goNext}
          disabled={!isStepValid(currentStep)}
          className="gap-2 bg-primary hover:bg-primary/90 text-white"
        >
          Next
          <ChevronRight className="w-4 h-4" />
        </Button>
      </div>
    )
  }

  // --- Main render ---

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
