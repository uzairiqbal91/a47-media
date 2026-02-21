'use client'

import { useState } from 'react'
import type { FormatSpec, SelectionCriteria, ScheduleType, TrendingVelocityFilter, RecencyHours } from '@/types/database'

interface AutomationFormProps {
  automation?: {
    name: string
    schedule_type: ScheduleType
    schedule_time?: string
    timezone: string
    selection_criteria: SelectionCriteria
    format_spec_id: string
    lens_id?: string
  }
  formatSpecs: FormatSpec[]
  lenses: Array<{ id: string; name: string }>
  categories: string[]
  onSubmit: (data: any) => Promise<void>
  onCancel: () => void
}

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

/** Detect user's IANA timezone, falling back to UTC */
function getBrowserTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
    // Use it if it's in our list, otherwise fall back to UTC
    return TIMEZONE_OPTIONS.some(o => o.value === tz) ? tz : 'UTC'
  } catch {
    return 'UTC'
  }
}

export function AutomationForm({
  automation,
  formatSpecs,
  lenses,
  categories,
  onSubmit,
  onCancel,
}: AutomationFormProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Form state
  const [name, setName] = useState(automation?.name || '')
  const [scheduleType, setScheduleType] = useState<ScheduleType>(automation?.schedule_type || 'daily')
  const [scheduleTime, setScheduleTime] = useState(automation?.schedule_time?.slice(0, 5) || '09:00')
  const [timezone, setTimezone] = useState(automation?.timezone || getBrowserTimezone())
  const [formatSpecId, setFormatSpecId] = useState(automation?.format_spec_id || '')
  const [lensId, setLensId] = useState(automation?.lens_id || '')

  // Selection criteria state
  const [selectedCategories, setSelectedCategories] = useState<string[]>(
    automation?.selection_criteria.categories || []
  )
  const [keywords, setKeywords] = useState<string[]>(
    automation?.selection_criteria.keywords || []
  )
  const [keywordInput, setKeywordInput] = useState('')
  const [minVelocity, setMinVelocity] = useState<TrendingVelocityFilter>(
    automation?.selection_criteria.min_trending_velocity || 'low'
  )
  const [recencyHours, setRecencyHours] = useState<RecencyHours>(
    automation?.selection_criteria.recency_hours || 24
  )

  const handleAddKeyword = () => {
    const keyword = keywordInput.trim()
    if (keyword && !keywords.includes(keyword)) {
      setKeywords([...keywords, keyword])
      setKeywordInput('')
    }
  }

  const handleRemoveKeyword = (keyword: string) => {
    setKeywords(keywords.filter(k => k !== keyword))
  }

  const handleCategoryToggle = (category: string) => {
    setSelectedCategories(prev =>
      prev.includes(category)
        ? prev.filter(c => c !== category)
        : [...prev, category]
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setIsLoading(true)
    setError(null)

    try {
      // Validation
      if (!name.trim()) {
        throw new Error('Name is required')
      }
      if (selectedCategories.length === 0) {
        throw new Error('Please select at least one category')
      }
      if (keywords.length === 0) {
        throw new Error('Please add at least one keyword')
      }
      if (!lensId) {
        throw new Error('Please select a House Lens')
      }
      if (!formatSpecId) {
        throw new Error('Please select an output format')
      }

      const data = {
        name: name.trim(),
        schedule_type: scheduleType,
        schedule_time: scheduleType === 'daily' ? `${scheduleTime}:00` : null,
        timezone,
        selection_criteria: {
          categories: selectedCategories.length > 0 ? selectedCategories : undefined,
          keywords: keywords.length > 0 ? keywords : undefined,
          min_trending_velocity: minVelocity !== 'low' ? minVelocity : undefined,
          recency_hours: recencyHours,
        },
        format_spec_id: formatSpecId,
        lens_id: lensId,
      }

      await onSubmit(data)
    } catch (err: any) {
      setError(err.message)
    } finally {
      setIsLoading(false)
    }
  }

  // Group format specs by type
  const groupedFormats = formatSpecs.reduce((acc, spec) => {
    if (!acc[spec.format]) acc[spec.format] = []
    acc[spec.format].push(spec)
    return acc
  }, {} as Record<string, FormatSpec[]>)

  return (
    <form onSubmit={handleSubmit} className="space-y-8">
      {/* Error Message */}
      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-red-800">
          <p className="text-sm font-medium">{error}</p>
        </div>
      )}

      {/* Basic Info */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6">
        <h2 className="text-lg font-bold text-neutral-900 mb-4">Basic Info</h2>

        <div>
          <label className="block text-sm font-semibold text-neutral-700 mb-2">
            Automation Name
          </label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Daily Tech Digest"
            required
            className="w-full px-4 py-3 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
          />
        </div>
      </div>

      {/* Schedule */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6">
        <h2 className="text-lg font-bold text-neutral-900 mb-4">Schedule</h2>

        <div className="space-y-4">
          <div className="flex gap-4">
            <button
              type="button"
              onClick={() => setScheduleType('hourly')}
              className={`flex-1 px-4 py-3 rounded-xl text-sm font-semibold transition-colors ${
                scheduleType === 'hourly'
                  ? 'bg-brand text-white'
                  : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
              }`}
            >
              Hourly
            </button>
            <button
              type="button"
              onClick={() => setScheduleType('daily')}
              className={`flex-1 px-4 py-3 rounded-xl text-sm font-semibold transition-colors ${
                scheduleType === 'daily'
                  ? 'bg-brand text-white'
                  : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
              }`}
            >
              Daily
            </button>
          </div>

          {scheduleType === 'daily' && (
            <>
              <div>
                <label className="block text-sm font-semibold text-neutral-700 mb-2">
                  Run Time
                </label>
                <input
                  type="time"
                  value={scheduleTime}
                  onChange={(e) => setScheduleTime(e.target.value)}
                  className="w-full px-4 py-3 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-neutral-700 mb-2">
                  Timezone
                </label>
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="w-full px-4 py-3 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
                >
                  {TIMEZONE_OPTIONS.map((tz) => (
                    <option key={tz.value} value={tz.value}>{tz.label}</option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Story Selection Criteria */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6">
        <h2 className="text-lg font-bold text-neutral-900 mb-2">Story Selection Criteria</h2>
        <p className="text-sm text-neutral-600 mb-6">
          Define what types of stories should trigger this automation. The AI will select the most appropriate story and generate content.
        </p>

        {/* Categories */}
        <div className="mb-6">
          <label className="block text-sm font-semibold text-neutral-700 mb-2">
            Categories
          </label>
          <div className="flex flex-wrap gap-2">
            {categories.map((category) => (
              <button
                key={category}
                type="button"
                onClick={() => handleCategoryToggle(category)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  selectedCategories.includes(category)
                    ? 'bg-brand text-white'
                    : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                }`}
              >
                {category}
              </button>
            ))}
          </div>
          {categories.length === 0 && (
            <p className="text-sm text-neutral-500 italic">No categories available</p>
          )}
        </div>

        {/* Keywords */}
        <div className="mb-6">
          <label className="block text-sm font-semibold text-neutral-700 mb-2">
            Keywords
          </label>
          <div className="flex gap-2 mb-2">
            <input
              type="text"
              value={keywordInput}
              onChange={(e) => setKeywordInput(e.target.value)}
              onKeyPress={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddKeyword())}
              placeholder="Add keyword..."
              className="flex-1 px-4 py-2 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent text-sm"
            />
            <button
              type="button"
              onClick={handleAddKeyword}
              className="px-4 py-2 bg-neutral-900 text-white rounded-xl text-sm font-semibold hover:bg-neutral-800"
            >
              Add
            </button>
          </div>
          {keywords.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {keywords.map((keyword) => (
                <span
                  key={keyword}
                  className="inline-flex items-center gap-1 px-3 py-1 bg-brand/10 text-brand rounded-full text-sm"
                >
                  {keyword}
                  <button
                    type="button"
                    onClick={() => handleRemoveKeyword(keyword)}
                    className="hover:text-brand/70"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Trending Velocity */}
        <div className="mb-6">
          <label className="block text-sm font-semibold text-neutral-700 mb-2">
            Minimum Trending Velocity
          </label>
          <select
            value={minVelocity}
            onChange={(e) => setMinVelocity(e.target.value as TrendingVelocityFilter)}
            className="w-full px-4 py-3 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
          >
            {VELOCITY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>

        {/* Recency */}
        <div>
          <label className="block text-sm font-semibold text-neutral-700 mb-2">
            Only consider stories from
          </label>
          <select
            value={recencyHours}
            onChange={(e) => setRecencyHours(parseInt(e.target.value) as RecencyHours)}
            className="w-full px-4 py-3 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
          >
            {RECENCY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
      </div>

      {/* House Lens */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6">
        <h2 className="text-lg font-bold text-neutral-900 mb-4">House Lens</h2>

        <div>
          <label className="block text-sm font-semibold text-neutral-700 mb-2">
            Brand Voice
          </label>
          <select
            value={lensId}
            onChange={(e) => setLensId(e.target.value)}
            required
            className="w-full px-4 py-3 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
          >
            <option value="">Select a lens...</option>
            {lenses.map((lens) => (
              <option key={lens.id} value={lens.id}>
                {lens.name}
              </option>
            ))}
          </select>
          {lenses.length === 0 && (
            <p className="mt-2 text-sm text-neutral-500 italic">
              No House Lenses found. Create one in the Lens Builder first.
            </p>
          )}
        </div>
      </div>

      {/* Output Format */}
      <div className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 p-6">
        <h2 className="text-lg font-bold text-neutral-900 mb-4">Output Format</h2>

        <div>
          <label className="block text-sm font-semibold text-neutral-700 mb-2">
            Content Format
          </label>
          <select
            value={formatSpecId}
            onChange={(e) => setFormatSpecId(e.target.value)}
            required
            className="w-full px-4 py-3 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-brand focus:border-transparent"
          >
            <option value="">Select a format...</option>
            {Object.entries(groupedFormats).map(([format, specs]) => (
              <optgroup key={format} label={format.charAt(0).toUpperCase() + format.slice(1)}>
                {specs.map((spec) => (
                  <option key={spec.id} value={spec.id}>
                    {spec.spec_name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
      </div>

      {/* Actions */}
      <div className="flex gap-4">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 px-6 py-3 bg-neutral-200 text-neutral-700 rounded-xl text-sm font-semibold hover:bg-neutral-300 transition-colors"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isLoading}
          className="flex-1 px-6 py-3 bg-neutral-900 text-white rounded-xl text-sm font-semibold hover:bg-neutral-800 transition-colors disabled:opacity-50"
        >
          {isLoading ? 'Creating...' : automation ? 'Save Changes' : 'Create Automation'}
        </button>
      </div>
    </form>
  )
}
