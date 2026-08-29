'use client'

import { Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * ENG-421 U6 (R10's UI half) — the interview questions, to read and to take into the call.
 *
 * The questions used to sit behind a Generate button the operator had to find and press. R10 makes
 * them appear the moment the sample voice lands, so by the time anyone looks at this row the only
 * thing left to do with them is READ them — and print them, because an interview is held away from
 * the screen this was written on.
 *
 * Print, not export: `window.print()` costs nothing, produces exactly what is on screen, and
 * carries no dependency. A PDF pipeline for six lists of questions would be infrastructure bought
 * for a stapler.
 */

export interface QuestionSection {
  section: string
  questions: string[]
}

export interface InterviewQuestionsCardProps {
  sections: QuestionSection[]
  clientName: string
}

export function InterviewQuestionsCard({ sections, clientName }: InterviewQuestionsCardProps) {
  if (sections.length === 0) {
    return (
      <p className="font-sans text-sm text-muted-foreground">
        No questions yet — they appear as soon as the voice draft is ready.
      </p>
    )
  }

  return (
    <div className="space-y-4" data-testid="interview-questions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-sans text-xs text-muted-foreground">
          Ask these on the call with {clientName}. You do not have to stick to them.
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => window.print()}
          className="gap-2 print:hidden"
        >
          <Printer className="h-4 w-4" aria-hidden="true" />
          Print
        </Button>
      </div>

      {sections.map((section) => (
        <section key={section.section} className="space-y-1.5">
          <h5 className="font-display text-sm font-semibold text-foreground">{section.section}</h5>
          <ol className="list-decimal space-y-1 pl-5">
            {section.questions.map((question) => (
              <li key={question} className="font-sans text-sm text-muted-foreground">
                {question}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}
