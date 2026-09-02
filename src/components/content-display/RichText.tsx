'use client'

import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { cn } from '@/lib/utils'
import { linkifyCitations } from '@/lib/content/citation-links'

/**
 * Renders a generated content body as rich text.
 *
 * Why this exists: the generic text prompt (`GENERATE_CONTENT` in
 * `src/lib/ai/wizard-prompts.ts`) emits a single markdown `body` string —
 * `## Heading`, `**bold**`, `- bullets`. Any text format whose `spec_name`
 * isn't in `TEXT_FORMAT_PROMPTS` (`src/lib/ai/text-prompts.ts`) falls back to
 * it, so e.g. "Text Post" produces markdown. The old renderer dropped that
 * string into a `whitespace-pre-wrap` div, which shows the literal `##` and
 * `**` to the operator.
 *
 * Note the old markup also carried Tailwind's `prose` class, which did nothing
 * here: `@tailwindcss/typography` styles real HTML elements, and a raw text
 * child has none. This component produces actual elements and styles them with
 * arbitrary variants — the same approach as `GuideRenderer` and `ChatMessage`,
 * neither of which relies on the typography plugin either.
 *
 * Use `renderMarkdown` from `src/lib/render-markdown.tsx` instead ONLY for chat
 * bubbles — it deliberately supports just bold/italic/code/bullets and would
 * leave `## Heading` untouched.
 */
/**
 * The editorial rich-text element styles, shared between the renderer and the WYSIWYG editor
 * surface so an article looks identical while reading and while editing.
 */
export const RICH_TEXT_CLASSES = [
  'text-foreground leading-relaxed',
  '[&_p]:my-3 first:[&_p]:mt-0 last:[&_p]:mb-0',
  '[&_h1]:text-xl [&_h1]:font-display [&_h1]:font-semibold [&_h1]:mt-6 [&_h1]:mb-2 first:[&_h1]:mt-0',
  '[&_h2]:text-lg [&_h2]:font-display [&_h2]:font-semibold [&_h2]:mt-6 [&_h2]:mb-2 first:[&_h2]:mt-0',
  '[&_h3]:text-base [&_h3]:font-semibold [&_h3]:mt-4 [&_h3]:mb-1.5 first:[&_h3]:mt-0',
  '[&_h4]:text-sm [&_h4]:font-semibold [&_h4]:mt-4 [&_h4]:mb-1.5',
  '[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-5',
  '[&_li]:my-1',
  '[&_strong]:font-semibold [&_em]:italic',
  '[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2',
  '[&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-editorial-rule [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground',
  '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[13px]',
  '[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3',
  '[&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_hr]:my-5 [&_hr]:border-editorial-rule',
  '[&_img]:my-5 [&_img]:w-full [&_img]:rounded-md [&_img]:border [&_img]:border-editorial-rule',
  '[&_table]:my-3 [&_table]:w-full [&_table]:border-collapse [&_table]:text-sm',
  '[&_th]:border [&_th]:border-editorial-rule [&_th]:px-2 [&_th]:py-1 [&_th]:text-left [&_th]:font-semibold',
  '[&_td]:border [&_td]:border-editorial-rule [&_td]:px-2 [&_td]:py-1',
].join(' ')

/**
 * In-text citation markers (⁽¹⁾) and the appended `Sources:` list arrive here as plain text — the
 * writer never links a marker, and the canonical footnote has to keep its exact bytes for the
 * publish-time dedupe and claim-check hash. `linkifyCitations` links both at the render seam, so a
 * marker takes the operator straight to the source that backs the sentence.
 */
export function RichText({
  children,
  className,
}: {
  children: string
  className?: string
}) {
  return (
    <div className={cn(RICH_TEXT_CLASSES, className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // Strip react-markdown's `node` prop so it isn't spread onto the DOM anchor.
          a: ({ node, ...props }) => (
            <a {...props} target="_blank" rel="noopener noreferrer" />
          ),
        }}
      >
        {linkifyCitations(children)}
      </ReactMarkdown>
    </div>
  )
}
