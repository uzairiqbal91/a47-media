'use client'

import { useState, useCallback } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import {
  Calendar,
  FileText,
  Hash,
  Bell,
  Eye,
  Share2,
  CheckCircle,
  Star,
  Check,
  ChevronLeft,
  ChevronRight,
  Video,
  Headphones,
  Type,
  Image,
  X,
  Plus,
  Sparkles,
  ArrowRight,
} from 'lucide-react'
import { motion, AnimatePresence } from 'motion/react'
import { cn } from '@/lib/utils'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type Recurrence = 'daily' | 'weekly' | 'biweekly' | 'monthly'

type DayOfWeek = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun'

type OutputFormat = 'video' | 'audio' | 'text' | 'graphics'

type NotificationMode = 'notify_only' | 'auto_proceed' | 'review_first' | 'no_notifications'

type Platform = 'twitter' | 'linkedin' | 'facebook' | 'instagram'

interface ScheduleData {
  recurrence: Recurrence
  daysOfWeek: DayOfWeek[]
  time: string
  timezone: string
  startDate: string
  runForever: boolean
  endDate: string
}

interface AutomationData {
  schedule: ScheduleData
  outputFormats: OutputFormat[]
  topics: string[]
  customTopics: string[]
  notificationMode: NotificationMode
  platforms: Platform[]
}

interface ScheduleAutomationWizardProps {
  onComplete?: (data: AutomationData) => void
  onCancel?: () => void
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DAYS_OF_WEEK: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

const RECURRENCE_OPTIONS: { value: Recurrence; label: string; description: string }[] = [
  { value: 'daily', label: 'Daily', description: 'Runs every day' },
  { value: 'weekly', label: 'Weekly', description: 'Runs once a week' },
  { value: 'biweekly', label: 'Biweekly', description: 'Runs every two weeks' },
  { value: 'monthly', label: 'Monthly', description: 'Runs once a month' },
]

const TIMEZONES = [
  { value: 'America/New_York', label: 'Eastern Time (ET)' },
  { value: 'America/Chicago', label: 'Central Time (CT)' },
  { value: 'America/Denver', label: 'Mountain Time (MT)' },
  { value: 'America/Los_Angeles', label: 'Pacific Time (PT)' },
  { value: 'America/Anchorage', label: 'Alaska Time (AKT)' },
  { value: 'Pacific/Honolulu', label: 'Hawaii Time (HT)' },
  { value: 'Europe/London', label: 'London (GMT/BST)' },
  { value: 'Europe/Berlin', label: 'Berlin (CET/CEST)' },
  { value: 'Europe/Paris', label: 'Paris (CET/CEST)' },
  { value: 'Asia/Dubai', label: 'Dubai (GST)' },
  { value: 'Asia/Kolkata', label: 'India (IST)' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT)' },
  { value: 'Asia/Tokyo', label: 'Tokyo (JST)' },
  { value: 'Asia/Shanghai', label: 'Shanghai (CST)' },
  { value: 'Australia/Sydney', label: 'Sydney (AEST/AEDT)' },
  { value: 'UTC', label: 'UTC' },
]

const OUTPUT_FORMATS: {
  value: OutputFormat
  label: string
  description: string
  icon: typeof Video
}[] = [
  { value: 'video', label: 'Video', description: 'AI-generated video scripts and clips', icon: Video },
  { value: 'audio', label: 'Audio', description: 'Podcast-style audio narratives', icon: Headphones },
  { value: 'text', label: 'Text', description: 'Articles, summaries, and threads', icon: Type },
  { value: 'graphics', label: 'Graphics', description: 'Carousels, infographics, and cards', icon: Image },
]

const DEFAULT_TOPICS = [
  'Politics',
  'Tech',
  'Business',
  'Sports',
  'Health',
  'Science',
  'Entertainment',
  'World',
]

const NOTIFICATION_OPTIONS: {
  value: NotificationMode
  label: string
  description: string
}[] = [
  { value: 'notify_only', label: 'Notify only', description: 'Send an alert when content is generated' },
  { value: 'auto_proceed', label: 'Auto-proceed', description: 'Automatically publish generated content' },
  { value: 'review_first', label: 'Review first', description: 'Pause for manual approval before publishing' },
  { value: 'no_notifications', label: 'No notifications', description: 'Run silently in the background' },
]

const PLATFORMS: {
  value: Platform
  label: string
  bgColor: string
  textColor: string
  charLimit: string
}[] = [
  { value: 'twitter', label: 'Twitter / X', bgColor: 'bg-black', textColor: 'text-white', charLimit: '280 characters' },
  { value: 'linkedin', label: 'LinkedIn', bgColor: 'bg-[#0A66C2]', textColor: 'text-white', charLimit: '3,000 characters' },
  { value: 'facebook', label: 'Facebook', bgColor: 'bg-[#1877F2]', textColor: 'text-white', charLimit: '63,206 characters' },
  { value: 'instagram', label: 'Instagram', bgColor: 'bg-gradient-to-br from-[#833AB4] via-[#FD1D1D] to-[#F77737]', textColor: 'text-white', charLimit: '2,200 characters' },
]

const STEPS = [
  { label: 'Schedule', icon: Calendar },
  { label: 'Format', icon: FileText },
  { label: 'Topics', icon: Hash },
  { label: 'Notifications', icon: Bell },
  { label: 'Preview', icon: Eye },
  { label: 'Platforms', icon: Share2 },
  { label: 'Confirm', icon: CheckCircle },
  { label: 'Complete', icon: Star },
] as const

// ---------------------------------------------------------------------------
// Utility helpers
// ---------------------------------------------------------------------------

function getTodayString(): string {
  const d = new Date()
  const year = d.getFullYear()
  const month = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function formatTimeTo12h(time24: string): string {
  const [hStr, mStr] = time24.split(':')
  const h = parseInt(hStr, 10)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const displayH = h % 12 || 12
  return `${displayH}:${mStr} ${ampm}`
}

function getTimezoneLabelShort(tz: string): string {
  const found = TIMEZONES.find((t) => t.value === tz)
  return found ? found.label : tz
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function ScheduleAutomationWizard({ onComplete, onCancel }: ScheduleAutomationWizardProps) {
  const [currentStep, setCurrentStep] = useState(0)
  const [maxStepReached, setMaxStepReached] = useState(0)
  const [showConfetti, setShowConfetti] = useState(false)

  const [wizardData, setWizardData] = useState<AutomationData>({
    schedule: {
      recurrence: 'daily',
      daysOfWeek: [],
      time: '09:00',
      timezone: 'America/New_York',
      startDate: getTodayString(),
      runForever: true,
      endDate: '',
    },
    outputFormats: [],
    topics: [],
    customTopics: [],
    notificationMode: 'notify_only',
    platforms: [],
  })

  const [customTopicInput, setCustomTopicInput] = useState('')

  // --- Updater helpers ---

  const updateSchedule = useCallback((partial: Partial<ScheduleData>) => {
    setWizardData((prev) => ({
      ...prev,
      schedule: { ...prev.schedule, ...partial },
    }))
  }, [])

  const toggleDayOfWeek = useCallback((day: DayOfWeek) => {
    setWizardData((prev) => {
      const days = prev.schedule.daysOfWeek.includes(day)
        ? prev.schedule.daysOfWeek.filter((d) => d !== day)
        : [...prev.schedule.daysOfWeek, day]
      return { ...prev, schedule: { ...prev.schedule, daysOfWeek: days } }
    })
  }, [])

  const toggleOutputFormat = useCallback((fmt: OutputFormat) => {
    setWizardData((prev) => {
      const formats = prev.outputFormats.includes(fmt)
        ? prev.outputFormats.filter((f) => f !== fmt)
        : [...prev.outputFormats, fmt]
      return { ...prev, outputFormats: formats }
    })
  }, [])

  const toggleTopic = useCallback((topic: string) => {
    setWizardData((prev) => {
      const topics = prev.topics.includes(topic)
        ? prev.topics.filter((t) => t !== topic)
        : [...prev.topics, topic]
      return { ...prev, topics }
    })
  }, [])

  const addCustomTopic = useCallback(() => {
    const trimmed = customTopicInput.trim()
    if (!trimmed) return
    setWizardData((prev) => {
      if (prev.customTopics.includes(trimmed) || prev.topics.includes(trimmed)) return prev
      return { ...prev, customTopics: [...prev.customTopics, trimmed] }
    })
    setCustomTopicInput('')
  }, [customTopicInput])

  const removeCustomTopic = useCallback((topic: string) => {
    setWizardData((prev) => ({
      ...prev,
      customTopics: prev.customTopics.filter((t) => t !== topic),
    }))
  }, [])

  const setNotificationMode = useCallback((mode: NotificationMode) => {
    setWizardData((prev) => ({ ...prev, notificationMode: mode }))
  }, [])

  const togglePlatform = useCallback((platform: Platform) => {
    setWizardData((prev) => {
      const platforms = prev.platforms.includes(platform)
        ? prev.platforms.filter((p) => p !== platform)
        : [...prev.platforms, platform]
      return { ...prev, platforms }
    })
  }, [])

  // --- Validation ---

  const isStepValid = useCallback(
    (step: number): boolean => {
      switch (step) {
        case 0: {
          // Schedule: time and timezone always present; start date required
          const s = wizardData.schedule
          if (!s.time || !s.timezone || !s.startDate) return false
          if (!s.runForever && !s.endDate) return false
          return true
        }
        case 1:
          return wizardData.outputFormats.length > 0
        case 2:
          return wizardData.topics.length > 0 || wizardData.customTopics.length > 0
        case 3:
          return true // notification mode always has a default
        case 4:
          return true // preview - always valid
        case 5:
          return wizardData.platforms.length > 0
        case 6:
          return true // confirm - always valid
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
    setMaxStepReached((prev) => Math.max(prev, next))

    // Trigger confetti on the final step
    if (next === STEPS.length - 1) {
      setShowConfetti(true)
      onComplete?.(wizardData)
    }
  }, [currentStep, wizardData, onComplete])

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

  // --- Step indicator ---

  const renderStepIndicator = () => (
    <div className="mb-8">
      {/* Progress bar background */}
      <div className="relative flex items-center justify-between">
        {/* Connector line */}
        <div className="absolute top-5 left-0 right-0 h-0.5 bg-border" />
        <div
          className="absolute top-5 left-0 h-0.5 bg-[#FF3C51] transition-all duration-500"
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
                  isCompleted &&
                    'bg-secondary border-secondary text-white',
                  isCurrent &&
                    'bg-[#FF3C51] border-[#FF3C51] text-white scale-110 shadow-lg',
                  !isCompleted &&
                    !isCurrent &&
                    'bg-muted border-border text-muted-foreground'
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

  // --- Step 1: Schedule Setup ---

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

      {/* Recurrence */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-3 block">Recurrence</Label>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {RECURRENCE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => updateSchedule({ recurrence: opt.value })}
              className={cn(
                'rounded-lg border p-3 text-left transition-all duration-300',
                wizardData.schedule.recurrence === opt.value
                  ? 'border-[#FF3C51] bg-[#FF3C51]/5 ring-1 ring-[#FF3C51]'
                  : 'border-border bg-card hover:border-foreground/20'
              )}
            >
              <span className="block text-sm font-semibold text-foreground">{opt.label}</span>
              <span className="block text-xs text-muted-foreground mt-0.5">{opt.description}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Day of week (for weekly/biweekly) */}
      {(wizardData.schedule.recurrence === 'weekly' ||
        wizardData.schedule.recurrence === 'biweekly') && (
        <div>
          <Label className="text-sm font-semibold text-foreground mb-3 block">Days of Week</Label>
          <div className="flex flex-wrap gap-2">
            {DAYS_OF_WEEK.map((day) => {
              const active = wizardData.schedule.daysOfWeek.includes(day)
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => toggleDayOfWeek(day)}
                  className={cn(
                    'w-12 h-10 rounded-lg text-sm font-medium transition-all duration-300',
                    active
                      ? 'bg-[#FF3C51] text-white shadow-md'
                      : 'bg-muted text-muted-foreground hover:bg-muted/80'
                  )}
                >
                  {day}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* Time picker */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Label className="text-sm font-semibold text-foreground mb-2 block">Time</Label>
          <Input
            type="time"
            value={wizardData.schedule.time}
            onChange={(e) => updateSchedule({ time: e.target.value })}
          />
        </div>

        {/* Timezone */}
        <div>
          <Label className="text-sm font-semibold text-foreground mb-2 block">Timezone</Label>
          <select
            value={wizardData.schedule.timezone}
            onChange={(e) => updateSchedule({ timezone: e.target.value })}
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Start date */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-2 block">Start Date</Label>
        <Input
          type="date"
          value={wizardData.schedule.startDate}
          onChange={(e) => updateSchedule({ startDate: e.target.value })}
          min={getTodayString()}
        />
      </div>

      {/* Run Forever toggle + optional end date */}
      <div className="rounded-lg border bg-card p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <Label className="text-sm font-semibold text-foreground">Run Forever</Label>
            <p className="text-xs text-muted-foreground mt-0.5">
              Keep the automation running indefinitely
            </p>
          </div>
          <Switch
            checked={wizardData.schedule.runForever}
            onCheckedChange={(checked) =>
              updateSchedule({ runForever: checked, endDate: checked ? '' : wizardData.schedule.endDate })
            }
          />
        </div>

        {!wizardData.schedule.runForever && (
          <div className="transition-all duration-300">
            <Label className="text-sm font-semibold text-foreground mb-2 block">End Date</Label>
            <Input
              type="date"
              value={wizardData.schedule.endDate}
              onChange={(e) => updateSchedule({ endDate: e.target.value })}
              min={wizardData.schedule.startDate || getTodayString()}
            />
          </div>
        )}
      </div>
    </div>
  )

  // --- Step 2: Output Format ---

  const renderOutputFormatStep = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
          Output Format
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Select one or more content formats to generate.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {OUTPUT_FORMATS.map((fmt) => {
          const selected = wizardData.outputFormats.includes(fmt.value)
          const IconComp = fmt.icon
          return (
            <button
              key={fmt.value}
              type="button"
              onClick={() => toggleOutputFormat(fmt.value)}
              className={cn(
                'relative rounded-xl border p-5 text-left transition-all duration-300',
                selected
                  ? 'border-[#FF3C51] bg-[#FF3C51]/5 ring-1 ring-[#FF3C51] shadow-md'
                  : 'border-border bg-card hover:border-foreground/20 hover:shadow-sm'
              )}
            >
              {selected && (
                <div className="absolute top-3 right-3 w-5 h-5 rounded-full bg-[#FF3C51] flex items-center justify-center">
                  <Check className="w-3 h-3 text-white" />
                </div>
              )}
              <div
                className={cn(
                  'w-10 h-10 rounded-lg flex items-center justify-center mb-3',
                  selected ? 'bg-[#FF3C51]/10 text-[#FF3C51]' : 'bg-muted text-muted-foreground'
                )}
              >
                <IconComp className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-semibold text-foreground">{fmt.label}</h3>
              <p className="text-xs text-muted-foreground mt-1">{fmt.description}</p>
            </button>
          )
        })}
      </div>

      {wizardData.outputFormats.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {wizardData.outputFormats.map((fmt) => (
            <Badge key={fmt} variant="secondary" className="capitalize">
              {fmt}
            </Badge>
          ))}
        </div>
      )}
    </div>
  )

  // --- Step 3: Interests & Topics ---

  const renderTopicsStep = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
          Interests &amp; Topics
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Choose the categories and topics the automation should focus on.
        </p>
      </div>

      {/* Default topic pills */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-3 block">Categories</Label>
        <div className="flex flex-wrap gap-2">
          {DEFAULT_TOPICS.map((topic) => {
            const active = wizardData.topics.includes(topic)
            return (
              <button
                key={topic}
                type="button"
                onClick={() => toggleTopic(topic)}
                className={cn(
                  'px-4 py-2 rounded-full text-sm font-medium transition-all duration-300',
                  active
                    ? 'bg-[#FF3C51] text-white shadow-md'
                    : 'bg-muted text-muted-foreground hover:bg-muted/80'
                )}
              >
                {topic}
              </button>
            )
          })}
        </div>
      </div>

      {/* Custom topic input */}
      <div>
        <Label className="text-sm font-semibold text-foreground mb-2 block">Custom Topics</Label>
        <div className="flex gap-2">
          <Input
            value={customTopicInput}
            onChange={(e) => setCustomTopicInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                addCustomTopic()
              }
            }}
            placeholder="Add a custom topic..."
            className="flex-1"
          />
          <Button
            type="button"
            variant="outline"
            onClick={addCustomTopic}
            disabled={!customTopicInput.trim()}
          >
            <Plus className="w-4 h-4" />
          </Button>
        </div>

        {wizardData.customTopics.length > 0 && (
          <div className="flex flex-wrap gap-2 mt-3">
            {wizardData.customTopics.map((topic) => (
              <span
                key={topic}
                className="inline-flex items-center gap-1.5 pl-3 pr-2 py-1.5 bg-[#FF3C51]/10 text-[#FF3C51] rounded-full text-sm font-medium"
              >
                {topic}
                <button
                  type="button"
                  onClick={() => removeCustomTopic(topic)}
                  className="hover:bg-[#FF3C51]/20 rounded-full p-0.5 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Summary */}
      {(wizardData.topics.length > 0 || wizardData.customTopics.length > 0) && (
        <div className="rounded-lg border bg-muted/50 p-3">
          <p className="text-xs text-muted-foreground">
            {wizardData.topics.length + wizardData.customTopics.length} topic
            {wizardData.topics.length + wizardData.customTopics.length !== 1 ? 's' : ''} selected
          </p>
        </div>
      )}
    </div>
  )

  // --- Step 4: Notifications ---

  const renderNotificationsStep = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
          Notifications
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Choose how you want to be notified when content is ready.
        </p>
      </div>

      <div className="space-y-3">
        {NOTIFICATION_OPTIONS.map((opt) => {
          const selected = wizardData.notificationMode === opt.value
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => setNotificationMode(opt.value)}
              className={cn(
                'w-full rounded-lg border p-4 text-left transition-all duration-300',
                selected
                  ? 'border-[#FF3C51] bg-[#FF3C51]/5 ring-1 ring-[#FF3C51]'
                  : 'border-border bg-card hover:border-foreground/20'
              )}
            >
              <div className="flex items-center gap-3">
                <div
                  className={cn(
                    'w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all duration-300',
                    selected ? 'border-[#FF3C51] bg-[#FF3C51]' : 'border-border'
                  )}
                >
                  {selected && <div className="w-2 h-2 rounded-full bg-white" />}
                </div>
                <div>
                  <span className="block text-sm font-semibold text-foreground">{opt.label}</span>
                  <span className="block text-xs text-muted-foreground mt-0.5">
                    {opt.description}
                  </span>
                </div>
              </div>
            </button>
          )
        })}
      </div>
    </div>
  )

  // --- Step 5: Preview ---

  const renderPreviewStep = () => {
    const allTopics = [...wizardData.topics, ...wizardData.customTopics]
    const scheduleLabel = RECURRENCE_OPTIONS.find(
      (r) => r.value === wizardData.schedule.recurrence
    )?.label

    return (
      <div className="space-y-6">
        <div>
          <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
            Preview
          </h2>
          <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
            Review your automation configuration before continuing.
          </p>
        </div>

        <div className="rounded-xl border bg-card divide-y divide-border">
          {/* Schedule */}
          <div className="p-4">
            <div className="flex items-center gap-2 mb-2">
              <Calendar className="w-4 h-4 text-[#FF3C51]" />
              <span className="text-sm font-semibold text-foreground">Schedule</span>
            </div>
            <div className="text-sm text-muted-foreground space-y-1 pl-6">
              <p>
                {scheduleLabel} at {formatTimeTo12h(wizardData.schedule.time)}{' '}
                ({getTimezoneLabelShort(wizardData.schedule.timezone)})
              </p>
              {wizardData.schedule.daysOfWeek.length > 0 && (
                <p>Days: {wizardData.schedule.daysOfWeek.join(', ')}</p>
              )}
              <p>
                Starts: {wizardData.schedule.startDate}
                {wizardData.schedule.runForever
                  ? ' (runs forever)'
                  : ` until ${wizardData.schedule.endDate}`}
              </p>
            </div>
          </div>

          {/* Output Formats */}
          <div className="p-4">
            <div className="flex items-center gap-2 mb-2">
              <FileText className="w-4 h-4 text-[#FF3C51]" />
              <span className="text-sm font-semibold text-foreground">Output Formats</span>
            </div>
            <div className="flex flex-wrap gap-2 pl-6">
              {wizardData.outputFormats.map((fmt) => (
                <Badge key={fmt} variant="secondary" className="capitalize">
                  {fmt}
                </Badge>
              ))}
            </div>
          </div>

          {/* Topics */}
          <div className="p-4">
            <div className="flex items-center gap-2 mb-2">
              <Hash className="w-4 h-4 text-[#FF3C51]" />
              <span className="text-sm font-semibold text-foreground">Topics</span>
            </div>
            <div className="flex flex-wrap gap-2 pl-6">
              {allTopics.map((topic) => (
                <Badge key={topic} variant="outline">
                  {topic}
                </Badge>
              ))}
            </div>
          </div>

          {/* Notifications */}
          <div className="p-4">
            <div className="flex items-center gap-2 mb-2">
              <Bell className="w-4 h-4 text-[#FF3C51]" />
              <span className="text-sm font-semibold text-foreground">Notification Mode</span>
            </div>
            <p className="text-sm text-muted-foreground pl-6">
              {NOTIFICATION_OPTIONS.find((n) => n.value === wizardData.notificationMode)?.label}
              {' -- '}
              {NOTIFICATION_OPTIONS.find((n) => n.value === wizardData.notificationMode)?.description}
            </p>
          </div>
        </div>
      </div>
    )
  }

  // --- Step 6: Platforms ---

  const renderPlatformsStep = () => (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-1">
          Platforms
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif]">
          Select the platforms where content will be distributed.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {PLATFORMS.map((platform) => {
          const selected = wizardData.platforms.includes(platform.value)
          return (
            <button
              key={platform.value}
              type="button"
              onClick={() => togglePlatform(platform.value)}
              className={cn(
                'relative rounded-xl border overflow-hidden transition-all duration-300',
                selected
                  ? 'ring-2 ring-[#FF3C51] shadow-lg'
                  : 'hover:shadow-md'
              )}
            >
              <div className={cn('p-5', platform.bgColor, platform.textColor)}>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-base font-semibold">{platform.label}</h3>
                  {selected && (
                    <div className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center">
                      <Check className="w-3.5 h-3.5" />
                    </div>
                  )}
                </div>
                <p className="text-xs opacity-80">Limit: {platform.charLimit}</p>
              </div>
            </button>
          )
        })}
      </div>

      {wizardData.platforms.length > 0 && (
        <div className="rounded-lg border bg-muted/50 p-3">
          <p className="text-xs text-muted-foreground">
            {wizardData.platforms.length} platform
            {wizardData.platforms.length !== 1 ? 's' : ''} selected
          </p>
        </div>
      )}
    </div>
  )

  // --- Step 7: Confirm ---

  const renderConfirmStep = () => {
    const allTopics = [...wizardData.topics, ...wizardData.customTopics]
    const scheduleLabel = RECURRENCE_OPTIONS.find(
      (r) => r.value === wizardData.schedule.recurrence
    )?.label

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

        <div className="rounded-xl border bg-card p-6 space-y-5">
          {/* Schedule summary */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Schedule
            </h3>
            <p className="text-sm text-foreground">
              {scheduleLabel} at {formatTimeTo12h(wizardData.schedule.time)}{' '}
              ({getTimezoneLabelShort(wizardData.schedule.timezone)})
            </p>
            {wizardData.schedule.daysOfWeek.length > 0 && (
              <p className="text-sm text-muted-foreground">
                {wizardData.schedule.daysOfWeek.join(', ')}
              </p>
            )}
            <p className="text-sm text-muted-foreground">
              {wizardData.schedule.startDate}
              {wizardData.schedule.runForever ? ' onwards' : ` to ${wizardData.schedule.endDate}`}
            </p>
          </div>

          {/* Formats */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Formats
            </h3>
            <div className="flex flex-wrap gap-2">
              {wizardData.outputFormats.map((fmt) => (
                <Badge key={fmt} variant="secondary" className="capitalize">
                  {fmt}
                </Badge>
              ))}
            </div>
          </div>

          {/* Topics */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Topics
            </h3>
            <div className="flex flex-wrap gap-2">
              {allTopics.map((t) => (
                <Badge key={t} variant="outline">
                  {t}
                </Badge>
              ))}
            </div>
          </div>

          {/* Notifications */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Notifications
            </h3>
            <p className="text-sm text-foreground">
              {NOTIFICATION_OPTIONS.find((n) => n.value === wizardData.notificationMode)?.label}
            </p>
          </div>

          {/* Platforms */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
              Platforms
            </h3>
            <div className="flex flex-wrap gap-2">
              {wizardData.platforms.map((p) => {
                const info = PLATFORMS.find((pl) => pl.value === p)
                return (
                  <Badge key={p} variant="secondary" className="capitalize">
                    {info?.label ?? p}
                  </Badge>
                )
              })}
            </div>
          </div>
        </div>
      </div>
    )
  }

  // --- Step 8: Complete ---

  const renderCompleteStep = () => (
    <div className="text-center space-y-6 py-8 relative overflow-hidden">
      {/* CSS confetti effect */}
      {showConfetti && (
        <div className="absolute inset-0 pointer-events-none overflow-hidden">
          {Array.from({ length: 24 }).map((_, i) => (
            <div
              key={i}
              className="absolute w-2 h-2 rounded-full opacity-0"
              style={{
                left: `${Math.random() * 100}%`,
                backgroundColor: ['#FF3C51', '#12122E', '#FF8C00', '#4CAF50', '#2196F3', '#9C27B0'][
                  i % 6
                ],
                animation: `confetti-fall ${2 + Math.random() * 2}s ease-out ${Math.random() * 0.5}s forwards`,
              }}
            />
          ))}
          <style>{`
            @keyframes confetti-fall {
              0% {
                transform: translateY(-20px) rotate(0deg) scale(0);
                opacity: 1;
              }
              50% {
                opacity: 1;
                transform: translateY(40vh) rotate(${180 + Math.random() * 360}deg) scale(1);
              }
              100% {
                transform: translateY(80vh) rotate(${360 + Math.random() * 720}deg) scale(0.5);
                opacity: 0;
              }
            }
          `}</style>
        </div>
      )}

      <div className="relative z-10">
        <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-4">
          <Sparkles className="w-8 h-8 text-primary" />
        </div>

        <h2 className="text-2xl font-bold font-['Saira_Semi_Condensed',sans-serif] text-foreground mb-2">
          Automation Created!
        </h2>
        <p className="text-sm text-muted-foreground font-['Montserrat',sans-serif] max-w-sm mx-auto">
          Your automation has been configured and is ready to run. You can manage it from the
          automations dashboard.
        </p>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-4 relative z-10">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            // Reset wizard
            setCurrentStep(0)
            setMaxStepReached(0)
            setShowConfetti(false)
            setWizardData({
              schedule: {
                recurrence: 'daily',
                daysOfWeek: [],
                time: '09:00',
                timezone: 'America/New_York',
                startDate: getTodayString(),
                runForever: true,
                endDate: '',
              },
              outputFormats: [],
              topics: [],
              customTopics: [],
              notificationMode: 'notify_only',
              platforms: [],
            })
          }}
          className="gap-2"
        >
          <Plus className="w-4 h-4" />
          Create Another
        </Button>
        <Button
          type="button"
          onClick={onCancel}
          className="gap-2 bg-[#FF3C51] hover:bg-[#FF3C51]/90 text-white"
        >
          View Automations
          <ArrowRight className="w-4 h-4" />
        </Button>
      </div>
    </div>
  )

  // --- Render current step content ---

  const renderStepContent = () => {
    switch (currentStep) {
      case 0:
        return renderScheduleStep()
      case 1:
        return renderOutputFormatStep()
      case 2:
        return renderTopicsStep()
      case 3:
        return renderNotificationsStep()
      case 4:
        return renderPreviewStep()
      case 5:
        return renderPlatformsStep()
      case 6:
        return renderConfirmStep()
      case 7:
        return renderCompleteStep()
      default:
        return null
    }
  }

  // --- Footer navigation ---

  const renderNavigation = () => {
    // No navigation on the complete step
    if (currentStep === STEPS.length - 1) return null

    const isConfirmStep = currentStep === 6

    return (
      <div className="flex items-center justify-between pt-6 border-t mt-6">
        {/* Previous */}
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

        {/* Next / Create */}
        <Button
          type="button"
          onClick={goNext}
          disabled={!isStepValid(currentStep)}
          className={cn(
            'gap-2',
            isConfirmStep
              ? 'bg-[#FF3C51] hover:bg-[#FF3C51]/90 text-white px-6'
              : 'bg-[#FF3C51] hover:bg-[#FF3C51]/90 text-white'
          )}
        >
          {isConfirmStep ? (
            <>
              <CheckCircle className="w-4 h-4" />
              Create Automation
            </>
          ) : (
            <>
              Next
              <ChevronRight className="w-4 h-4" />
            </>
          )}
        </Button>
      </div>
    )
  }

  // --- Main render ---

  return (
    <div className="w-full max-w-2xl mx-auto font-['Montserrat',sans-serif]">
      {/* Step indicator */}
      {currentStep < STEPS.length - 1 && renderStepIndicator()}

      {/* Step content */}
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

      {/* Navigation */}
      {renderNavigation()}
    </div>
  )
}
