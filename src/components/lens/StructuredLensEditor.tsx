'use client'

import { useState } from 'react'

export interface LensData {
  brand_voice: string
  target_audience: string
  topics_covered: string
  tone_style: string
  editorial_perspective: string
  content_goals: string
}

interface StructuredLensEditorProps {
  lensData: LensData
  onChange: (updatedData: LensData) => void
  disabled?: boolean
}

interface Section {
  key: keyof LensData
  title: string
  description: string
  placeholder: string
}

const SECTIONS: Section[] = [
  {
    key: 'brand_voice',
    title: 'Brand Voice & Personality',
    description: 'Your unique identity, credentials, values, and communication style',
    placeholder: 'Describe your brand voice, personality traits, and what makes you distinct...'
  },
  {
    key: 'target_audience',
    title: 'Target Audience',
    description: 'Who you speak to, their needs, pain points, and context',
    placeholder: 'Describe your ideal readers, their demographics, interests, and challenges...'
  },
  {
    key: 'topics_covered',
    title: 'Topics Covered',
    description: 'The themes, subjects, and areas you focus on',
    placeholder: 'List the topics, industries, and themes you typically write about...'
  },
  {
    key: 'tone_style',
    title: 'Tone & Style',
    description: 'Your writing tone, formality, and stylistic preferences',
    placeholder: 'Describe your tone, vocabulary choices, sentence structure, and stylistic patterns...'
  },
  {
    key: 'editorial_perspective',
    title: 'Editorial Perspective',
    description: 'Your unique angle, stance, and worldview',
    placeholder: 'Explain your unique perspective, how you frame stories, and what you stand for...'
  },
  {
    key: 'content_goals',
    title: 'Content Goals',
    description: 'What you want your content to achieve',
    placeholder: 'Describe what you want readers to think, feel, or do after reading your content...'
  }
]

export function StructuredLensEditor({ lensData, onChange, disabled = false }: StructuredLensEditorProps) {
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set(['brand_voice']))

  const toggleSection = (key: string) => {
    const newExpanded = new Set(expandedSections)
    if (newExpanded.has(key)) {
      newExpanded.delete(key)
    } else {
      newExpanded.add(key)
    }
    setExpandedSections(newExpanded)
  }

  const handleFieldChange = (key: keyof LensData, value: string) => {
    onChange({
      ...lensData,
      [key]: value
    })
  }

  return (
    <div className="space-y-4">
      {SECTIONS.map((section) => {
        const isExpanded = expandedSections.has(section.key)
        const hasContent = lensData[section.key]?.trim().length > 0

        return (
          <div
            key={section.key}
            className="bg-white/40 backdrop-blur-xl rounded-2xl border border-white/80 shadow-lg shadow-black/5 overflow-hidden"
          >
            {/* Section Header */}
            <button
              onClick={() => toggleSection(section.key)}
              disabled={disabled}
              className="w-full px-6 py-4 flex items-center justify-between hover:bg-white/60 transition-colors disabled:opacity-50"
            >
              <div className="flex items-center gap-4 flex-1 text-left">
                <div className="flex-shrink-0">
                  {isExpanded ? (
                    <svg className="w-5 h-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                  ) : (
                    <svg className="w-5 h-5 text-neutral-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  )}
                </div>
                <div className="flex-1">
                  <h3 className="text-lg font-bold text-neutral-900">{section.title}</h3>
                  <p className="text-sm text-neutral-600 mt-0.5">{section.description}</p>
                </div>
              </div>
              <div className="flex-shrink-0 ml-4">
                {hasContent ? (
                  <span className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-semibold bg-emerald-50 text-emerald-600">
                    <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                    </svg>
                    Complete
                  </span>
                ) : (
                  <span className="inline-flex items-center px-2 py-1 rounded text-xs font-semibold bg-neutral-100 text-neutral-500">
                    Empty
                  </span>
                )}
              </div>
            </button>

            {/* Section Content */}
            {isExpanded && (
              <div className="px-6 pb-6 border-t border-neutral-200">
                <textarea
                  value={lensData[section.key]}
                  onChange={(e) => handleFieldChange(section.key, e.target.value)}
                  disabled={disabled}
                  rows={8}
                  className="mt-4 w-full px-4 py-3 bg-white/80 border-2 border-neutral-200 rounded-xl focus:border-primary focus:outline-none transition-colors resize-none disabled:opacity-50 disabled:cursor-not-allowed"
                  placeholder={section.placeholder}
                />
                <div className="mt-2 flex items-center justify-between text-xs text-neutral-500">
                  <span>{lensData[section.key]?.length || 0} characters</span>
                  {lensData[section.key]?.trim().length === 0 && (
                    <span className="text-amber-600">This section is required</span>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
