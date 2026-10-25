'use client'

import { useState } from 'react'
import type { NewsletterOutput } from '@/types/text-content'
import { durableDisplayLinks } from '@/lib/storage/durable-display-links'
import { RichText } from './RichText'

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
      content.sources_footer?.trim(),
    ]
    // ENG-588 — a copy carries the stored picture links, never a signed one a page handed out.
    await navigator.clipboard.writeText(durableDisplayLinks(parts.filter(Boolean).join('\n')))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="max-w-xl mx-auto">
      <div className="bg-muted/50 rounded-t-xl border border border-b-0 px-4 py-3 space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold text-muted-foreground/60 uppercase w-16">Subject</span>
          <span className="text-sm font-bold text-foreground">{content.subject_line}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold text-muted-foreground/60 uppercase w-16">Preview</span>
          <span className="text-xs text-muted-foreground">{content.preview_text}</span>
        </div>
      </div>

      <div className="bg-white rounded-b-xl border border px-6 py-5 space-y-4">
        <p className="text-sm text-foreground">{content.greeting}</p>

        <p className="text-sm text-foreground leading-relaxed">{content.introduction}</p>

        {content.sections.map((section, idx) => (
          <div key={idx} className="border-l-3 border-primary/30 pl-4 space-y-2">
            <h3 className="font-bold text-foreground text-sm">{section.heading}</h3>
            <p className="text-sm text-foreground leading-relaxed">{section.body}</p>
            {section.key_takeaway && (
              <div className="bg-primary/5 rounded-lg px-3 py-2 border border-primary/10">
                <p className="text-xs font-semibold text-primary">
                  {section.key_takeaway}
                </p>
              </div>
            )}
          </div>
        ))}

        <div className="pt-2">
          <p className="text-sm text-foreground mb-3">{content.cta.text}</p>
          <div className="inline-block px-5 py-2.5 bg-primary text-white rounded-lg text-sm font-semibold">
            {content.cta.button_text}
          </div>
        </div>

        <div className="pt-2 border-t border">
          <p className="text-sm text-muted-foreground whitespace-pre-wrap">{content.sign_off}</p>
        </div>

        {content.sources_footer && (
          <div className="pt-2 border-t border text-sm text-muted-foreground">
            <RichText>{content.sources_footer.trim()}</RichText>
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between">
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="font-semibold text-muted-foreground">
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
