'use client'

import { Badge } from '@/components/ui/badge'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'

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
  const handleFieldChange = (key: keyof LensData, value: string) => {
    onChange({
      ...lensData,
      [key]: value
    })
  }

  return (
    <Accordion type="multiple" defaultValue={['brand_voice']} className="space-y-3">
      {SECTIONS.map((section) => {
        const hasContent = lensData[section.key]?.trim().length > 0

        return (
          <AccordionItem
            key={section.key}
            value={section.key}
            className="rounded-lg border bg-card overflow-hidden"
          >
            <AccordionTrigger
              disabled={disabled}
              className="px-6 py-4 hover:bg-muted/50 hover:no-underline [&[data-state=open]]:border-b"
            >
              <div className="flex items-center gap-4 flex-1 text-left">
                <div className="flex-1">
                  <h3 className="text-base font-bold text-foreground">{section.title}</h3>
                  <p className="text-sm text-muted-foreground mt-0.5">{section.description}</p>
                </div>
                <div className="flex-shrink-0 mr-2">
                  {hasContent ? (
                    <Badge className="bg-emerald-50 text-emerald-600 border-0 font-semibold text-xs">
                      Complete
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="font-semibold text-xs">
                      Empty
                    </Badge>
                  )}
                </div>
              </div>
            </AccordionTrigger>

            <AccordionContent className="px-6 pb-6 pt-4">
              <textarea
                value={lensData[section.key]}
                onChange={(e) => handleFieldChange(section.key, e.target.value)}
                disabled={disabled}
                rows={8}
                className="w-full px-4 py-3 bg-background border-2 border rounded-xl focus:border-primary focus:outline-none transition-colors resize-none disabled:opacity-50 disabled:cursor-not-allowed text-sm"
                placeholder={section.placeholder}
              />
              <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                <span>{lensData[section.key]?.length || 0} characters</span>
                {lensData[section.key]?.trim().length === 0 && (
                  <span className="text-amber-600">This section is required</span>
                )}
              </div>
            </AccordionContent>
          </AccordionItem>
        )
      })}
    </Accordion>
  )
}
