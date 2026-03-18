import React from 'react'

/** Escape HTML entities to prevent XSS when using dangerouslySetInnerHTML */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Render simple markdown (bold, italic, code, bullets) as React elements with XSS protection */
export function renderMarkdown(text: string) {
  const lines = text.split('\n')
  return lines.map((line, i) => {
    if (line === '') return <br key={i} />
    // Escape HTML first to prevent XSS
    let processed = escapeHtml(line)
    // Bold: **text**
    processed = processed.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
    // Italic: *text* (but not inside bold)
    processed = processed.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>')
    // Inline code: `code`
    processed = processed.replace(/`([^`]+)`/g, '<code class="bg-black/5 dark:bg-white/10 px-1 rounded text-xs font-mono">$1</code>')
    // Bullet points: - item or * item (match against original unescaped line)
    if (/^[-*]\s/.test(line)) {
      processed = '<span class="pl-2">\u2022 ' + processed.replace(/^[-*]\s/, '') + '</span>'
    }
    return <span key={i} className="block" dangerouslySetInnerHTML={{ __html: processed }} />
  })
}
