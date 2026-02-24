'use client'

import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { X, Plus } from 'lucide-react'

// NYT-style news categories
const PRESET_CATEGORIES = [
  'Politics',
  'Business',
  'Technology',
  'Science',
  'Health',
  'Sports',
  'Arts & Culture',
  'World',
  'Climate & Environment',
  'Opinion',
  'Lifestyle',
  'Education',
  'Real Estate',
  'Food & Dining',
  'Travel',
  'Fashion',
  'Automotive',
  'Cryptocurrency',
]

const MAX_INTERESTS = 30
const MAX_INTEREST_LENGTH = 50

interface HybridInterestsSelectorProps {
  interests: string[]
  onInterestsChange: (interests: string[]) => void
}

export function HybridInterestsSelector({ interests, onInterestsChange }: HybridInterestsSelectorProps) {
  const [customInput, setCustomInput] = useState('')

  const togglePreset = (category: string) => {
    if (interests.some(i => i.toLowerCase() === category.toLowerCase())) {
      onInterestsChange(interests.filter(i => i.toLowerCase() !== category.toLowerCase()))
    } else if (interests.length < MAX_INTERESTS) {
      onInterestsChange([...interests, category])
    }
  }

  const addCustomInterest = () => {
    const trimmed = customInput.trim()
    if (!trimmed) return
    if (trimmed.length > MAX_INTEREST_LENGTH) return
    if (interests.some(i => i.toLowerCase() === trimmed.toLowerCase())) {
      setCustomInput('')
      return
    }
    if (interests.length >= MAX_INTERESTS) return

    onInterestsChange([...interests, trimmed])
    setCustomInput('')
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      addCustomInterest()
    }
  }

  const removeInterest = (interest: string) => {
    onInterestsChange(interests.filter(i => i !== interest))
  }

  const isSelected = (category: string) =>
    interests.some(i => i.toLowerCase() === category.toLowerCase())

  // Split interests into preset and custom for display
  const customInterests = interests.filter(
    i => !PRESET_CATEGORIES.some(p => p.toLowerCase() === i.toLowerCase())
  )

  return (
    <div className="space-y-4">
      {/* Preset category chips */}
      <div>
        <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif] mb-2">
          Select news categories you follow
        </p>
        <div className="flex flex-wrap gap-2">
          {PRESET_CATEGORIES.map(category => (
            <button
              key={category}
              type="button"
              onClick={() => togglePreset(category)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  togglePreset(category)
                }
              }}
              className={`px-3 py-1.5 rounded-full text-xs font-['Montserrat',sans-serif] font-medium border transition-all cursor-pointer ${
                isSelected(category)
                  ? 'bg-primary text-white border-primary shadow-sm'
                  : 'bg-background text-foreground border-border hover:border-primary/50 hover:bg-primary/5'
              }`}
            >
              {category}
            </button>
          ))}
        </div>
      </div>

      {/* Custom interest input */}
      <div>
        <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif] mb-2">
          Add custom interests
        </p>
        <div className="flex gap-2">
          <Input
            value={customInput}
            onChange={(e) => setCustomInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="e.g., Formula 1, Artificial Intelligence..."
            maxLength={MAX_INTEREST_LENGTH}
            className="h-9 text-sm"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={addCustomInterest}
            disabled={!customInput.trim() || interests.length >= MAX_INTERESTS}
            className="h-9 px-3"
          >
            <Plus className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Custom interests display */}
      {customInterests.length > 0 && (
        <div>
          <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif] mb-2">
            Your custom interests
          </p>
          <div className="flex flex-wrap gap-2">
            {customInterests.map(interest => (
              <Badge
                key={interest}
                className="px-3 py-1.5 rounded-full text-xs font-['Montserrat',sans-serif] font-semibold bg-secondary text-white hover:bg-secondary/85 cursor-pointer transition-all"
                onClick={() => removeInterest(interest)}
              >
                {interest}
                <X className="w-3 h-3 ml-1.5" />
              </Badge>
            ))}
          </div>
        </div>
      )}

      {/* Counter */}
      <p className="text-xs text-muted-foreground font-['Montserrat',sans-serif]">
        {interests.length} / {MAX_INTERESTS} interests selected
      </p>
    </div>
  )
}
