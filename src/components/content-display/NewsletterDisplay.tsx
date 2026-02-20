'use client'

import { useState } from 'react'
import type { NewsletterOutput } from '@/types/text-content'

interface NewsletterDisplayProps {
  data: NewsletterOutput
}

export function NewsletterDisplay({ data }: NewsletterDisplayProps) {
  const [copied, setCopied] = useState(false)
  const { content, generation_meta } = data

  const handleCopy = async () => {
    // Build plain text version
    const parts = [
      `Subject: ${content.subject_line}`,
      `Preview: ${content.preview_text}`,
      '',
      content.greeting,
      '',
      content.introduction,
      '',
      ...content.sections.flatMap(s => [
        `## ${s.heading}`,
        s.body,
        s.key_takeaway ? `> ${s.key_takeaway}` : '',
        '',
      ]),
      content.cta.text,
      `[${content.cta.button_text}]`,
      '',
      content.sign_off,
    ]
    await navigator.clipboard.writeText(parts.filter(Boolean).join('\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="max-w-xl mx-auto">
      {/* Email envelope header */}
      <div className="bg-neutral-50 rounded-t-xl border border-neutral-200 border-b-0 px-4 py-3 space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold text-neutral-400 uppercase w-16">Subject</span>
          <span className="text-sm font-bold text-neutral-900">{content.subject_line}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold text-neutral-400 uppercase w-16">Preview</span>
          <span className="text-xs text-neutral-500">{content.preview_text}</span>
        </div>
      </div>

      {/* Email body */}
      <div className="bg-white rounded-b-xl border border-neutral-200 px-6 py-5 space-y-4">
        {/* Greeting */}
        <p className="text-sm text-neutral-700">{content.greeting}</p>

        {/* Introduction */}
        <p className="text-sm text-neutral-800 leading-relaxed">{content.introduction}</p>

        {/* Sections */}
        {content.sections.map((section, idx) => (
          <div key={idx} className="border-l-3 border-primary/30 pl-4 space-y-2">
            <h3 className="font-bold text-neutral-900 text-sm">{section.heading}</h3>
            <p className="text-sm text-neutral-700 leading-relaxed">{section.body}</p>
            {section.key_takeaway && (
              <div className="bg-primary/5 rounded-lg px-3 py-2 border border-primary/10">
                <p className="text-xs font-semibold text-primary">
                  {section.key_takeaway}
                </p>
              </div>
            )}
          </div>
        ))}

        {/* CTA */}
        <div className="pt-2">
          <p className="text-sm text-neutral-700 mb-3">{content.cta.text}</p>
          <div className="inline-block px-5 py-2.5 bg-primary text-white rounded-lg text-sm font-semibold">
            {content.cta.button_text}
          </div>
        </div>

        {/* Sign-off */}
        <div className="pt-2 border-t border-neutral-100">
          <p className="text-sm text-neutral-600 whitespace-pre-wrap">{content.sign_off}</p>
        </div>
      </div>

      {/* Meta bar */}
      <div className="mt-3 flex items-center justify-between">
        <div className="flex items-center gap-3 text-xs text-neutral-500">
          <span className="font-semibold text-neutral-600">
            {generation_meta.word_count || '?'} words
          </span>
          <span>{content.sections.length} sections</span>
        </div>
        <button
          onClick={handleCopy}
          className="px-3 py-1.5 text-xs font-semibold text-primary hover:bg-primary/5 rounded-lg transition-colors flex items-center gap-1.5"
        >
          {copied ? (
            <>
              <svg className="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
              </svg>
              Copied!
            </>
          ) : (
            <>
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
              </svg>
              Copy Newsletter
            </>
          )}
        </button>
      </div>
    </div>
  )
}
