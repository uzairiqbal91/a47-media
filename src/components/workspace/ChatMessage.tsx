'use client'

import { STARTED_BY_AUTOMATION_LABEL } from '@/lib/automation/client-visible-instruction'
import { cn } from '@/lib/utils'
import {
  Check,
  Loader2,
  AlertCircle,
  ExternalLink,
  Globe,
  Film,
  FileText,
  BookmarkPlus,
} from 'lucide-react'
import { memo, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { timeAgo } from '@/components/ai-videos/utils'
import { bufferIncompleteMarkdown } from '@/lib/format/buffer-incomplete-markdown'
import { isDocumentAttachmentPath, isVideoAttachmentPath } from '@/lib/workspace/storage-buckets'
import { userBubbleLabel } from './chat-ui-messages'
import {
  sourcesFromToolResult,
  toolStepFromMessage,
  type ToolGroupStep,
} from './chat-tool-group'

interface Source {
  url: string
  title: string
  source_name?: string
  /** Publish date (ISO/RFC 2822) when the research backend supplied one — rendered as a freshness
   *  label on the chip (#360.1). Absent for undated sources → no suffix. */
  published_date?: string
  /**
   * ENG-276 / ENG-568 — the server-derived structured label, when the row carries one. Read here for
   * `video` only, to say a citation is a transcript rather than a page. A value this component does
   * not recognise renders exactly as before, so a future member cannot break the receipt.
   */
  source_class?: string
}

/** Freshness label ("· 2h ago") for a dated source, or null when the date is missing/unparseable. */
export function freshnessLabel(published_date?: string): string | null {
  if (!published_date) return null
  const t = new Date(published_date).getTime()
  if (Number.isNaN(t)) return null
  return timeAgo(published_date)
}

/** Readable host for a citation chip (e.g. https://www.reuters.com/… → reuters.com). */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return 'link'
  }
}

/** Compact GitHub-flavoured markdown for agent replies — links open in a new tab. */
function MarkdownText({ content }: { content: string }) {
  return (
    <div
      className={cn(
        'type-body-xs',
        '[&_p]:my-1.5 first:[&_p]:mt-0 last:[&_p]:mb-0',
        '[&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5',
        '[&_li]:my-0.5',
        '[&_h1]:text-sm [&_h1]:font-semibold [&_h1]:mt-2 [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:mt-2 [&_h3]:font-semibold',
        '[&_strong]:font-semibold',
        '[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2',
        '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-xs',
        '[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3',
        '[&_pre_code]:bg-transparent [&_pre_code]:p-0',
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          // Strip react-markdown's `node` prop so it isn't spread onto the DOM anchor.
          a: ({ node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
        }}
      >
        {bufferIncompleteMarkdown(content)}
      </ReactMarkdown>
    </div>
  )
}

/** Clickable citation chips — the actual sources a research turn pulled from the live web. */
function Citations({ sources }: { sources: Source[] }) {
  if (!sources.length) return null
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {sources.slice(0, 8).map((s, i) => {
        const fresh = freshnessLabel(s.published_date)
        return (
          <a
            key={`${s.url}-${i}`}
            href={s.url}
            target="_blank"
            rel="noopener noreferrer"
            title={s.title}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 type-micro text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
          >
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
            {s.source_name || hostOf(s.url)}
            {fresh && <span className="text-muted-foreground/70">· {fresh}</span>}
          </a>
        )
      })}
    </div>
  )
}

export interface ChatMessageData {
  id: string
  role: 'user' | 'agent' | 'system'
  messageType: 'text' | 'status' | 'error' | 'tool_call' | 'tool_group' | 'structured_choice'
  content: string
  metadata?: Record<string, unknown>
  createdAt?: string
  /** Human sender's display name (R11) — set on 'user' messages, null on agent/tool/system. */
  senderName?: string | null
  /** True when this human turn was sent by the current viewer. */
  isOwn?: boolean
  /** Unattended automation/cron user row — chrome is "Started by automation", never "You". */
  fromAutomation?: boolean
}

interface ChatMessageProps {
  message: ChatMessageData
  /** Current-turn progress only; past timeline groups receive no label. */
  progressLabel?: string | null
  /** U5: promote an attached image to the brand kit. Absent → no promote affordance. */
  onPromoteAttachment?: (path: string) => void | Promise<unknown>
  /** 1:1 agent chat: the viewer's own bubbles say "You". Multi-human threads keep names. */
  soloOperatorThread?: boolean
}

/**
 * Memoized: token-by-token streaming re-renders the whole list on every RAF flush (~60/s), and
 * without a memo boundary each flush re-parses markdown through ReactMarkdown for EVERY prior
 * message — up to the 200 a conversation can load — to redraw the one that changed.
 *
 * Default shallow comparison: `dbMessages` keeps object identity across renders, so loaded history
 * — the expensive part, and the bulk of the list — is correctly skipped. Since ENG-214 the LIVE
 * turn's rows are re-derived from the SDK each render and so can't bail out; that is bounded by the
 * handful of rows in one turn, and ENG-212's grouping shrinks it further by collapsing a run of
 * tool rows into one.
 *
 * Every variant's ROOT element carries `data-message-id` (ENG-120, U11): chat search jumps to a
 * matched message by querying for it, and a variant that forgets the attribute becomes silently
 * un-jumpable — the search result would open the chat and do nothing.
 */
export const ChatMessage = memo(function ChatMessage({ message, onPromoteAttachment, progressLabel, soloOperatorThread }: ChatMessageProps) {
  if (message.messageType === 'status') {
    return <StatusMessage messageId={message.id} content={message.content} />
  }

  if (message.messageType === 'error') {
    return <ErrorMessage messageId={message.id} content={message.content} />
  }

  // ENG-212: ChatPanel groups its list before rendering, so a bare `tool_call` normally never
  // arrives. It is still the row type the server persists and `chat-ui-messages` projects, so an
  // ungrouped one is rendered as the group of one it is — rather than falling through to a text
  // bubble showing the raw "research_topic: Done".
  if (message.messageType === 'tool_call' || message.messageType === 'tool_group') {
    const steps =
      message.messageType === 'tool_call'
        ? [toolStepFromMessage(message)]
        : message.metadata?.steps
    return (
      <ToolGroupMessage
        messageId={message.id}
        metadata={{ ...message.metadata, steps }}
        progressLabel={progressLabel}
      />
    )
  }

  // Interview rows are `structured_choice` so they do not join model history as assistant text.
  // They still read as a normal agent bubble.
  if (message.role === 'user') {
    return (
      <UserMessage
        message={message}
        onPromoteAttachment={onPromoteAttachment}
        soloOperatorThread={soloOperatorThread}
      />
    )
  }

  // ENG-1936 — stills `find_video_stills` took: a gallery, each still opening full size. `url` is
  // server-signed on the history read; a still without one (a live insert before the next read)
  // shows a waiting tile rather than a broken image.
  const videoStills = videoStillsOf(message.metadata)
  if (videoStills.length > 0) {
    return (
      <div className="flex justify-start" data-message-id={message.id}>
        <div className="max-w-[85%] w-full px-3 py-3 bg-card border border-border rounded-2xl rounded-bl-sm">
          <p className="type-body-xs text-muted-foreground mb-2">{message.content}</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5" data-testid="video-stills-gallery">
            {videoStills.map((still) => still.url ? (
              <a key={still.path} href={still.url} target="_blank" rel="noopener noreferrer" title={`Still at ${clockTime(still.at)}`} className="relative block border border-border overflow-hidden">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={still.url} alt={`Still from the video at ${clockTime(still.at)}`} className="aspect-video w-full object-cover" />
                <span className="absolute bottom-1 left-1 bg-black/60 text-white type-micro px-1">{clockTime(still.at)}</span>
              </a>
            ) : (
              <span key={still.path} className="aspect-video border border-border bg-muted flex items-center justify-center type-micro text-muted-foreground">
                {clockTime(still.at)}
              </span>
            ))}
          </div>
        </div>
      </div>
    )
  }

  // Agent text message — rendered as markdown (links, lists, bold, code) so it reads like a real
  // assistant reply instead of a raw text blob.
  return (
    <div className="flex justify-start" data-message-id={message.id}>
      <div className="max-w-[85%] px-4 py-3 bg-card border border-border rounded-2xl rounded-bl-sm">
        <MarkdownText content={message.content} />
      </div>
    </div>
  )
})

/** ENG-1936 — a message's stills, as the history read signed them (bounded, typed defensively). */
export function videoStillsOf(metadata: unknown): Array<{ path: string; at: number; url?: string }> {
  const raw = (metadata as { videoStills?: unknown } | null | undefined)?.videoStills
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 6).flatMap((still) => {
    const s = still as { path?: unknown; at?: unknown; url?: unknown }
    return typeof s.path === 'string' && typeof s.at === 'number'
      ? [{ path: s.path, at: s.at, ...(typeof s.url === 'string' ? { url: s.url } : {}) }]
      : []
  })
}

/** Seconds → "m:ss" or "h:mm:ss". PURE. */
function clockTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/**
 * The human's own bubble. U4: attached images render as chips under the bubble (`url` is
 * server-signed on the history read; a missing url means the transient object expired — the
 * chip degrades to a labelled tile instead of a broken image). U5: each live chip can be
 * PROMOTED to the brand kit — the hover bookmark fires the workspace-scoped promote route;
 * content-hash dedupe on the server means a repeat click is a toast, not a duplicate row.
 * ENG-841: a video (known by its bucket) gets a film tile, never an `<img>` and never a promote
 * button; its url is still what tells a live video from an expired one.
 */
function UserMessage({
  message,
  onPromoteAttachment,
  soloOperatorThread,
}: {
  message: ChatMessageData
  onPromoteAttachment?: (path: string) => void | Promise<unknown>
  soloOperatorThread?: boolean
}) {
  const [promotingPath, setPromotingPath] = useState<string | null>(null)
  const atts = Array.isArray((message.metadata as { attachments?: unknown } | undefined)?.attachments)
    ? ((message.metadata as { attachments: Array<{ path?: string; name?: string; url?: string }> }).attachments)
    : []
  const label = message.fromAutomation
    ? STARTED_BY_AUTOMATION_LABEL
    : userBubbleLabel({
        senderName: message.senderName,
        isOwn: message.isOwn,
        soloOperatorThread,
      })
  return (
    <div className="flex flex-col items-end gap-1" data-message-id={message.id}>
      {label && (
        <span className="type-micro text-muted-foreground pr-1.5">{label}</span>
      )}
      {message.content && (
        <div className="max-w-[85%] px-4 py-3 bg-primary text-primary-foreground rounded-2xl rounded-br-sm type-body-xs">
          {message.content}
        </div>
      )}
      {atts.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1.5 pr-0.5">
          {atts.map((a, i) => {
            const isVideo = isVideoAttachmentPath(a.path ?? '')
            // ENG-978 — a report opens in a new tab; it is never drawn as an <img>.
            const isDocument = isDocumentAttachmentPath(a.path ?? '')
            return a.url && isDocument ? (
              <a
                key={`${a.path ?? i}`}
                href={a.url}
                target="_blank"
                rel="noopener noreferrer"
                title={a.name || 'Attached document'}
                className="h-16 max-w-[10rem] rounded-lg border border-border bg-muted flex items-center gap-1.5 px-2 type-micro text-muted-foreground hover:text-foreground"
              >
                <FileText className="h-4 w-4 flex-shrink-0" />
                <span className="line-clamp-3 break-all">{a.name || 'Document'}</span>
              </a>
            ) : a.url && isVideo ? (
              <span
                key={`${a.path ?? i}`}
                title={a.name || 'Attached video'}
                className="h-16 w-16 rounded-lg border border-border bg-muted flex flex-col items-center justify-center gap-1 type-micro text-muted-foreground"
              >
                <Film className="h-4 w-4" />
                Video
              </span>
            ) : a.url ? (
              <div key={`${a.path ?? i}`} className="relative group" title={a.name || 'Attached image'}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={a.url}
                  alt={a.name || 'Attached image'}
                  className="h-16 w-16 rounded-lg border border-border object-cover"
                />
                {onPromoteAttachment && a.path && (
                  <button
                    type="button"
                    title="Save to brand kit"
                    disabled={promotingPath === a.path}
                    onClick={() => {
                      setPromotingPath(a.path!)
                      Promise.resolve(onPromoteAttachment(a.path!)).finally(() =>
                        setPromotingPath((p) => (p === a.path ? null : p)),
                      )
                    }}
                    className="absolute bottom-0.5 right-0.5 h-5 w-5 rounded-md bg-black/60 text-white items-center justify-center hidden group-hover:flex disabled:opacity-60"
                  >
                    {promotingPath === a.path ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <BookmarkPlus className="h-3 w-3" />
                    )}
                  </button>
                )}
              </div>
            ) : (
              <span
                key={`${a.path ?? i}`}
                title={a.name || (isDocument ? 'Attached document (expired)' : isVideo ? 'Attached video (expired)' : 'Attached image (expired)')}
                className="h-16 w-16 rounded-lg border border-border bg-muted flex items-center justify-center type-micro text-muted-foreground text-center px-1"
              >
                expired
              </span>
            )
          })}
        </div>
      )}
    </div>
  )
}

function StatusMessage({ messageId, content }: { messageId: string; content: string }) {
  try {
    const parsed = JSON.parse(content)
    if (parsed.conversationId) {
      // This is the initial metadata event — don't render
      return null
    }
  } catch {
    // Not JSON — treat as plain status text
  }

  return (
    <div className="flex justify-start" data-message-id={messageId}>
      <div className="max-w-[85%] px-3.5 py-2.5 bg-card border border-border rounded-xl text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          <span>{content}</span>
        </div>
      </div>
    </div>
  )
}

function ErrorMessage({ messageId, content }: { messageId: string; content: string }) {
  return (
    <div className="flex justify-start" data-message-id={messageId}>
      <div className="max-w-[85%] px-3.5 py-2.5 bg-destructive/5 border border-destructive/20 rounded-xl text-xs text-destructive flex items-center gap-2">
        <AlertCircle className="h-3.5 w-3.5 flex-shrink-0" />
        <span>{content}</span>
      </div>
    </div>
  )
}

/**
 * ENG-212 — a run of consecutive tool calls as a vertical activity timeline.
 *
 * The one renderer for tool activity: a single ungrouped `tool_call` is dispatched here as a group
 * of one, so there is no second shell to keep in sync.
 *
 * Steps are VISIBLE rather than folded behind a "Worked through N steps" header. Hiding them was
 * worth it while each row read as a raw function name; now that a row reads as a sentence ("Sourcing
 * the story — reuters.com, ft.com") the fold costs the operator the one thing they came for, which
 * is knowing where the piece came from. What stays hidden is the raw JSON, one click down per step.
 */
function ToolGroupMessage({
  messageId,
  metadata,
  progressLabel,
}: {
  messageId: string
  metadata?: Record<string, unknown>
  progressLabel?: string | null
}) {
  const steps = Array.isArray(metadata?.steps) ? (metadata.steps as ToolGroupStep[]) : []
  const runningStepIndex = steps.findIndex((step) => step.status === 'running')

  // The chip strip is the FALLBACK provenance view: it covers steps whose result this panel cannot
  // render inline (an unrecognised tool, or a research result in an unexpected shape). A step that
  // already lists its sources as rows is skipped, or every outlet would appear twice — once as a
  // row and again as a chip directly beneath it. Deduped by url across the steps it does cover.
  const seen = new Set<string>()
  const sources = steps
    .filter((step) => !hasRenderedResult(step))
    .flatMap((step) => sourcesFromToolResult(step.result) as Source[])
    .filter((s) => {
      if (seen.has(s.url)) return false
      seen.add(s.url)
      return true
    })

  return (
    // Full width, not the 85% a chat bubble gets: this is an activity trace rather than something
    // the agent said, and the extra room is what stops the subject truncating after three words.
    <div className="flex w-full flex-col items-start justify-start" data-message-id={messageId}>
      <ol className="w-full">
        {steps.map((step, i) => (
          <ToolStepRow
            key={`${step.toolCallId}-${i}`}
            step={step}
            last={i === steps.length - 1}
            progressLabel={i === runningStepIndex && progressLabel
              ? `Step ${i + 1} · ${progressLabel}`
              : null}
          />
        ))}
      </ol>
      <Citations sources={sources} />
    </div>
  )
}

/**
 * One step on the timeline: a status node on a connecting rail, its subject, and its result.
 *
 * A research step shows its sources INLINE — that is the operator's actual question ("where did this
 * come from?") and putting it behind a click means it goes unread. Everything else stays one line
 * until asked for.
 */
function ToolStepRow({
  step,
  last,
  progressLabel,
}: {
  step: ToolGroupStep
  last: boolean
  progressLabel?: string | null
}) {
  const StepIcon =
    step.status === 'failed' ? AlertCircle : step.status === 'done' ? Check : Loader2
  const iconClass =
    step.status === 'failed'
      ? 'text-destructive'
      : step.status === 'done'
        ? 'text-teal-600'
        : 'text-primary animate-spin'

  const rendered = step.errorText ? null : renderedResult(step)

  return (
    <li className={cn('relative pl-8', !last && 'pb-3')}>
      {/* The rail is decorative — the <ol> already carries the sequence for a screen reader. */}
      {!last && (
        <span
          className="absolute left-[11px] top-6 bottom-0 w-px bg-black/10"
          aria-hidden="true"
        />
      )}
      <span className="absolute left-0 top-0 flex h-[22px] w-[22px] items-center justify-center rounded-md border border-border bg-card">
        <StepIcon className={cn('h-3 w-3', iconClass)} />
      </span>

      <div className="flex min-h-[22px] flex-wrap items-center gap-x-1.5 text-xs">
        <span className="font-medium text-foreground">{step.label}</span>
        {step.detail && <span className="text-muted-foreground">{step.detail}</span>}
        {progressLabel && (
          <span className="type-micro tabular-nums text-muted-foreground">{progressLabel}</span>
        )}
      </div>

      {step.errorText && (
        <p className="mt-1.5 rounded-md border border-destructive/20 bg-destructive/5 p-2 type-body-xs text-destructive">
          {step.errorText}
        </p>
      )}
      {rendered}
      {hasPayload(step) && <StepPayload step={step} rendered={!!rendered} />}
    </li>
  )
}

/** Whether a step has anything behind its chevron — a running call has an input but no outcome yet. */
function hasPayload(step: ToolGroupStep): boolean {
  return step.args != null || step.result != null || !!step.errorText
}

/**
 * The exact call behind a step, on demand.
 *
 * The AI SDK's `ai-elements` Tool panel — the reference this started from — puts raw JSON in the
 * step itself, because its reader is the developer who wrote the tool. This panel's reader is a
 * publisher checking their sourcing, and `"article_id": "a4890aef-…"` tells them nothing. So the
 * readable view is inline and the JSON is a toggle: still one click away when a result looks wrong,
 * never the thing occupying the chat.
 */
function StepPayload({ step, rendered }: { step: ToolGroupStep; rendered: boolean }) {
  const [raw, setRaw] = useState(false)

  return (
    <div className="mt-1.5 space-y-1.5">
      <button
        type="button"
        onClick={() => setRaw(!raw)}
        aria-expanded={raw}
        className="type-micro uppercase text-muted-foreground underline underline-offset-2 hover:text-foreground"
      >
        {raw ? 'Hide details' : rendered ? 'Show raw' : 'Show details'}
      </button>
      {raw && (
        <>
          {step.args != null && <JsonBlock heading="Parameters" value={step.args} />}
          {step.result != null && <JsonBlock heading="Result" value={step.result} />}
        </>
      )}
    </div>
  )
}

/** The operator-readable view of a step's result, or null when this tool has no bespoke renderer. */
function renderedResult(step: ToolGroupStep): ReactNode | null {
  const scan = scanData(step)
  if (scan) return <ScanTrendingResult data={scan} />
  const data = researchData(step)
  return data ? <ResearchResult data={data} /> : null
}

/** Whether {@link renderedResult} will produce something — asked before rendering, to avoid
 *  repeating inline sources as chips. Kept beside it so the two cannot disagree. */
function hasRenderedResult(step: ToolGroupStep): boolean {
  return researchData(step) !== undefined || scanData(step) !== undefined
}

/**
 * `?? undefined` so an explicit `data: null` is treated as "nothing to render" by BOTH
 * {@link renderedResult} and {@link hasRenderedResult}. They used different truthiness tests on this
 * value, so a null result counted as rendered — suppressing the fallback provenance chips — while
 * rendering nothing, leaving a bare step row with no result view at all.
 */
function scanData(step: ToolGroupStep): ScanResultData | undefined {
  if (step.toolName !== 'scan_trending') return undefined
  return (step.result as { data?: ScanResultData | null } | undefined)?.data ?? undefined
}

function researchData(step: ToolGroupStep): ResearchResultData | undefined {
  if (step.toolName !== 'research_topic') return undefined
  return (step.result as { data?: ResearchResultData } | undefined)?.data
}

interface ResearchResultData {
  title?: string
  summary?: string
  sources?: Source[]
  /** Set when every cited source is a social post — the piece cannot be published as factual. */
  unverified_note?: string
  /** Operator-pasted URLs the verifier could not read. Their absence from the citations is the point. */
  unread_urls?: string[]
}

/**
 * `research_topic`'s result, as the person deciding whether to publish needs to read it.
 *
 * Source order is meaningful (ENG-176 pins operator URLs first), so this is a list rather than the
 * chip cloud under the group — and every source is shown, not the chips' first eight, because "which
 * outlets did this come from" is the whole question.
 */
function ResearchResult({ data }: { data: ResearchResultData }) {
  const sources = Array.isArray(data.sources) ? data.sources : []
  return (
    <div className="mt-1.5 space-y-1.5">
      {data.unverified_note && (
        <p className="rounded-md border border-destructive/20 bg-destructive/5 p-2 type-body-xs text-destructive">
          {data.unverified_note}
        </p>
      )}
      {data.unread_urls?.length ? (
        <p className="rounded-md border border-border bg-card p-2 type-body-xs text-muted-foreground">
          Could not read: {data.unread_urls.join(', ')}
        </p>
      ) : null}
      {sources.length > 0 && (
        // Capped and scrollable rather than clamped to the first few: the count is the operator's
        // check on how well-sourced the piece is, so a long list must stay countable without pushing
        // the reply itself off screen.
        <ul className="max-h-52 overflow-y-auto rounded-md border border-border bg-card/60">
          {sources.map((s, i) => {
            const fresh = freshnessLabel(s.published_date)
            return (
              <li key={`${s.url}-${i}`} className="border-b border-border/60 last:border-b-0">
                <a
                  href={s.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={s.title}
                  className="flex items-center gap-2 px-2.5 py-1.5 transition-colors hover:bg-black/[0.03]"
                >
                  {/* ENG-568 — a transcript is not a page, and the receipt says which it was.
                      "Where did this come from" is the question this list answers, and a video
                      answered by a film icon is read at a glance. */}
                  {s.source_class === 'video' ? (
                    <Film className="h-3 w-3 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
                  ) : (
                    <Globe className="h-3 w-3 flex-shrink-0 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span className="truncate type-micro text-foreground">
                    {s.source_class === 'video' ? `Watched: ${s.title}` : s.title}
                  </span>
                  <span className="ml-auto flex-shrink-0 type-micro text-muted-foreground">
                    {s.source_name || hostOf(s.url)}
                    {fresh ? ` · ${fresh}` : ''}
                  </span>
                </a>
              </li>
            )
          })}
        </ul>
      )}
      {data.title && (
        <p className="type-micro text-foreground">{data.title}</p>
      )}
      {data.summary && (
        <p className="line-clamp-3 type-body-xs text-muted-foreground">
          {data.summary}
        </p>
      )}
    </div>
  )
}

interface ScanTopic {
  rank?: number
  topic?: string
  why_trending?: string
  traction?: string
  /** Chatter. NEVER sources — the result carries no `source_urls` and no article id by design. */
  discussion_links?: string[]
}

interface ScanResultData {
  status?: 'found' | 'nothing_found' | 'uncorroborated' | 'no_subject' | 'platform_unreadable'
  platform_label?: string
  window_hours?: number
  window_enforced?: boolean
  topics?: ScanTopic[]
  unreadable_reason?: string
  discarded_uncorroborated?: number
  /** ENG-2138: the plain reason on an empty Instagram or TikTok scan (the words searched, the window). */
  nothing_found_reason?: string
  subject_scanned?: string
  subject_source?: 'operator' | 'workspace_beat'
  beat?: string | null
  off_beat?: boolean
}

/**
 * ENG-482 — `scan_trending`'s result, labelled as what it is.
 *
 * ── Why this panel is not optional ──
 * A ranked list beside a "write this" button reads as a list of STORIES. It is the opposite: it is
 * what people are posting about, which is the category most in need of checking. The tool's own
 * safety is structural — the result carries no `article_id` and no `source_urls`, so nothing here
 * can be cited or published as verified fact whatever anyone believes about the screen. This panel
 * exists so the screen does not say something the data contradicts, and it became required the
 * moment the tool went to every client rather than staff only.
 *
 * So the header states "leads, not verified stories" ALWAYS — not only when something looks
 * doubtful — and the per-topic links are labelled "chatter", visibly separate from the source rows
 * `ResearchResult` renders directly above in the same timeline.
 *
 * The four statuses are distinct on purpose and must stay so: "the platform had nothing" and
 * "topics were found but none could be evidenced" are different facts about the world, and
 * collapsing them is the exact silent-empty failure the tool was built to avoid.
 */
/** "48 hours", or "90 days" for a brand's Instagram window (ENG-2138). */
function scanWindowText(hours: number): string {
  return hours >= 72 ? `${Math.round(hours / 24)} days` : `${hours} hours`
}

function ScanTrendingResult({ data }: { data: ScanResultData }) {
  const topics = Array.isArray(data.topics) ? data.topics : []
  const platform = data.platform_label || 'social'

  const notice =
    data.status === 'platform_unreadable' ? data.unreadable_reason
    : data.status === 'uncorroborated'
      ? `Found ${data.discarded_uncorroborated ?? 'some'} possible ${
          data.discarded_uncorroborated === 1 ? 'topic' : 'topics'
        } on ${platform}, but could not verify a real post behind any of them, so none are shown. `
        + 'That is not the same as nothing being discussed — worth asking again.'
    : data.status === 'no_subject'
      // NOT "nothing was discussed" — no search ran. Saying otherwise asserts something false about
      // the world, which is the failure this whole tool is built around.
      ? 'No subject to scan: this workspace has not said what it covers, so there was nothing to '
        + 'look for. Name a topic, or complete the brand setup.'
    : data.status === 'nothing_found'
      ? data.nothing_found_reason
        || `Nothing was being discussed about this on ${platform} in the last ${scanWindowText(data.window_hours ?? 48)}.`
      : null

  return (
    <div className="mt-1.5 space-y-1.5">
      {topics.length > 0 && (
        <p className="rounded-md border border-warning/30 bg-warning/5 p-2 type-body-xs text-warning">
          Leads, not verified stories — this is what people are posting about on {platform}, not
          reporting. Nothing here is a source. Pick one and it goes through normal research first.
        </p>
      )}

      {notice && (
        <p className="rounded-md border border-border bg-card p-2 type-body-xs text-muted-foreground">
          {notice}
        </p>
      )}

      {topics.length > 0 && (
        <ul className="max-h-72 overflow-y-auto rounded-md border border-border bg-card/60">
          {topics.map((t, i) => {
            const links = Array.isArray(t.discussion_links) ? t.discussion_links : []
            return (
              <li key={`${t.topic}-${i}`} className="border-b border-border/60 px-2.5 py-2 last:border-b-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="type-micro tabular-nums text-muted-foreground">{t.rank ?? i + 1}.</span>
                  <span className="type-micro text-foreground">{t.topic}</span>
                  {t.traction && (
                    <span className="ml-auto flex-shrink-0 type-micro text-muted-foreground">
                      {t.traction}
                    </span>
                  )}
                </div>
                {t.why_trending && (
                  <p className="mt-0.5 pl-4 type-body-xs text-muted-foreground">
                    {t.why_trending}
                  </p>
                )}
                {links.length > 0 && (
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 pl-4">
                    {/* "chatter", never "sources" — the word is the point. */}
                    <span className="type-micro uppercase text-muted-foreground/70">
                      chatter
                    </span>
                    {links.map((url, j) => (
                      <a
                        key={`${url}-${j}`}
                        href={url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={url}
                        className="rounded border border-border px-1.5 py-0.5 type-micro text-muted-foreground transition-colors hover:bg-black/[0.03]"
                      >
                        {hostOf(url)} post {j + 1}
                      </a>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {/* `subject_scanned` is guarded, not assumed: `subject_source` is 'workspace_beat' whenever the
          operator named nothing — including the platform-unreadable and no-subject paths, where the
          subject is '' and there was no beat. Without the check this printed "Scanned this brand’s
          own beat:" with nothing after the colon, claiming a scan that never happened. */}
      {(data.off_beat || (data.subject_source === 'workspace_beat' && data.subject_scanned)) && (
        <p className="type-body-xs text-muted-foreground">
          {data.off_beat
            ? 'Outside this brand’s usual beat — you asked for it specifically.'
            : `Scanned this brand’s own beat: ${data.subject_scanned}`}
        </p>
      )}

      {/* Only X can bound the window server-side; saying so beats implying a freshness we cannot enforce. */}
      {topics.length > 0 && data.window_enforced === false && (
        <p className="type-body-xs text-muted-foreground">
          {platform} results cannot be limited to a recent window — some of these may be older than
          they look.
        </p>
      )}
    </div>
  )
}

/** Longest raw payload rendered before it is cut — a tool result can be an entire research corpus. */
const JSON_BLOCK_MAX_CHARS = 4_000

function JsonBlock({
  heading,
  value,
  tone,
}: {
  heading: string
  value: unknown
  tone?: 'error'
}) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  const shown =
    text.length > JSON_BLOCK_MAX_CHARS
      ? `${text.slice(0, JSON_BLOCK_MAX_CHARS)}\n… truncated (${text.length} chars)`
      : text

  return (
    <div className="space-y-1">
      <h4 className="type-micro uppercase text-muted-foreground">
        {heading}
      </h4>
      <pre
        className={cn(
          'max-h-56 overflow-auto rounded border border-border bg-card p-2 font-mono type-body-xs whitespace-pre-wrap break-words',
          tone === 'error' ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {shown}
      </pre>
    </div>
  )
}
