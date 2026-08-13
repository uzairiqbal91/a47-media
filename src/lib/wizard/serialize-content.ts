import { isStructuredTextContent } from '@/types/text-content'
import { isAudioScriptOutput, isPodcastScriptOutput } from '@/types/audio-content'

/**
 * Serialize a generated content output into plain text for download.
 *
 * Handles every text-based shape the wizard can produce: podcast scripts
 * (speaker dialogue), single-voice audio scripts, and structured text content
 * (articles, threads, newsletters/emails). Falls back to the raw `body` field
 * or a pretty-printed JSON dump when the shape is unrecognized.
 *
 * Pure and side-effect free so it can be unit-tested independently of the
 * Step6 download UI. The non-text branches (infographic image, carousel ZIP,
 * audio/video file) are handled by the caller before reaching this helper.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function serializeContentToText(content: any): string {
  if (isPodcastScriptOutput(content)) {
    return content.script.segments
      .map((seg: any) =>
        seg.dialogue
          .map((turn: any) => `${turn.speaker}: ${turn.text}`)
          .join('\n')
      )
      .join('\n\n')
  }

  if (isAudioScriptOutput(content)) {
    return content.script.segments.map((s) => s.script).join('\n\n')
  }

  if (isStructuredTextContent(content)) {
    const c = content.content || content
    if (c.full_text) {
      return c.full_text
    }
    if (c.tweets) {
      return [
        c.tweets.map((t: any) => t.text).join('\n\n'),
        typeof c.sources_footer === 'string' ? c.sources_footer.trim() : '',
      ].filter(Boolean).join('\n\n')
    }
    if (c.subject_line) {
      const parts = [
        `Subject: ${c.subject_line}`,
        c.greeting, '', c.introduction, '',
        ...(c.sections || []).flatMap((s: any) => [
          `## ${s.heading}`, s.body, s.key_takeaway ? `> ${s.key_takeaway}` : '', '',
        ]),
        c.cta?.text, c.sign_off,
        typeof c.sources_footer === 'string' ? c.sources_footer.trim() : '',
      ]
      return parts.filter(Boolean).join('\n')
    }
    if (c.title && c.sections) {
      const parts = [
        `# ${c.title}`, '', c.introduction, '',
        ...(c.sections || []).flatMap((s: any) => [`## ${s.heading}`, '', s.body, '']),
        c.conclusion,
      ]
      return parts.filter(Boolean).join('\n')
    }
    return JSON.stringify(content, null, 2)
  }

  return content.body || JSON.stringify(content, null, 2)
}
