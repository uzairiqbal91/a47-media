import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

interface GuideRendererProps {
  markdown: string
}

export function GuideRenderer({ markdown }: GuideRendererProps) {
  // Strip YAML frontmatter (---...---) before rendering
  // Also strip a leading H1 — the page already displays the template name as its own heading
  const content = markdown
    .replace(/^---[\s\S]*?---\n*/, '')
    .replace(/^#\s+.+\n*/, '')

  return (
    <div className="
      [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-foreground [&_h1]:mb-4 [&_h1]:mt-0
      [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-foreground [&_h2]:mt-8 [&_h2]:mb-3 [&_h2]:border-b [&_h2]:border-border [&_h2]:pb-1
      [&_h3]:text-base [&_h3]:font-medium [&_h3]:text-foreground [&_h3]:mt-5 [&_h3]:mb-2
      [&_h4]:text-sm [&_h4]:font-semibold [&_h4]:text-foreground [&_h4]:mt-4 [&_h4]:mb-1
      [&_p]:text-sm [&_p]:leading-relaxed [&_p]:text-muted-foreground [&_p]:mb-4
      [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-4 [&_ul]:space-y-1
      [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-4 [&_ol]:space-y-1
      [&_li]:text-sm [&_li]:text-muted-foreground
      [&_strong]:text-foreground [&_strong]:font-semibold
      [&_em]:text-muted-foreground [&_em]:italic
      [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_a]:decoration-primary/40
      [&_table]:w-full [&_table]:text-sm [&_table]:mb-6 [&_table]:border-collapse [&_table]:rounded-lg [&_table]:overflow-hidden
      [&_thead]:bg-muted/60
      [&_th]:text-left [&_th]:font-semibold [&_th]:text-foreground [&_th]:py-2.5 [&_th]:px-4 [&_th]:border [&_th]:border-border
      [&_td]:py-2.5 [&_td]:px-4 [&_td]:border [&_td]:border-border [&_td]:text-muted-foreground [&_td]:align-top
      [&_blockquote]:border-l-4 [&_blockquote]:border-primary/40 [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground [&_blockquote]:italic [&_blockquote]:mb-4 [&_blockquote]:bg-muted/30 [&_blockquote]:py-2 [&_blockquote]:rounded-r
      [&_code]:text-xs [&_code]:bg-muted [&_code]:rounded [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-foreground
      [&_pre]:bg-muted [&_pre]:rounded-lg [&_pre]:p-4 [&_pre]:mb-4 [&_pre]:overflow-x-auto
      [&_hr]:border-border [&_hr]:my-6
    ">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
    </div>
  )
}
