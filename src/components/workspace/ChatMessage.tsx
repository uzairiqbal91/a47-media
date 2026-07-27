'use client'

import { cn } from '@/lib/utils'
import {
  Check,
  Loader2,
  AlertCircle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  BookmarkPlus,
} from 'lucide-react'
import { memo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { TOOL_LABELS } from '@/lib/agent/tool-labels'
import type { AgentToolName } from '@/lib/agent/tool-registry'
import { timeAgo } from '@/components/ai-videos/utils'

interface Source {
  url: string
  title: string
  source_name?: string
  /** Publish date (ISO/RFC 2822) when the research backend supplied one — rendered as a freshness
   *  label on the chip (#360.1). Absent for undated sources → no suffix. */
  published_date?: string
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
        'text-[13px] leading-relaxed',
        '[&_p]:my-1.5 first:[&_p]:mt-0 last:[&_p]:mb-0',
        '[&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1.5 [&_ol]:list-decimal [&_ol]:pl-5',
        '[&_li]:my-0.5',
        '[&_h1]:text-sm [&_h1]:font-semibold [&_h1]:mt-2 [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:mt-2 [&_h3]:font-semibold',
        '[&_strong]:font-semibold',
        '[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2',
        '[&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:text-[12px]',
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
        {content}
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
            className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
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
  messageType: 'text' | 'status' | 'error' | 'tool_call'
  content: string
  metadata?: Record<string, unknown>
  createdAt?: string
  /** Human sender's display name (R11) — set on 'user' messages, null on agent/tool/system. */
  senderName?: string | null
}

interface ChatMessageProps {
  message: ChatMessageData
  /** U5: promote an attached image to the brand kit. Absent → no promote affordance. */
  onPromoteAttachment?: (path: string) => void | Promise<unknown>
}

/**
 * Memoized: token-by-token streaming re-renders the whole list on every RAF flush (~60/s), and
 * without a memo boundary each flush re-parses markdown through ReactMarkdown for EVERY prior
 * message — up to the 200 a conversation can load — to redraw the one that changed.
 *
 * Default shallow comparison is correct here: ChatPanel's delta updater rebuilds only the
 * streaming message's object (`updated[idx] = { ...updated[idx], content }`), so every other
 * message keeps its reference and is correctly skipped.
 *
 * Every variant's ROOT element carries `data-message-id` (ENG-120, U11): chat search jumps to a
 * matched message by querying for it, and a variant that forgets the attribute becomes silently
 * un-jumpable — the search result would open the chat and do nothing.
 */
export const ChatMessage = memo(function ChatMessage({ message, onPromoteAttachment }: ChatMessageProps) {
  if (message.messageType === 'status') {
    return <StatusMessage messageId={message.id} content={message.content} />
  }

  if (message.messageType === 'error') {
    return <ErrorMessage messageId={message.id} content={message.content} />
  }

  if (message.messageType === 'tool_call') {
    return (
      <ToolCallMessage
        messageId={message.id}
        content={message.content}
        metadata={message.metadata}
      />
    )
  }

  // Text messages
  if (message.role === 'user') {
    return <UserMessage message={message} onPromoteAttachment={onPromoteAttachment} />
  }

  // Agent text message — rendered as markdown (links, lists, bold, code) so it reads like a real
  // assistant reply instead of a raw text blob.
  return (
    <div className="flex justify-start" data-message-id={message.id}>
      <div className="max-w-[85%] px-4 py-3 bg-card border border-black/10 rounded-2xl rounded-bl-sm">
        <MarkdownText content={message.content} />
      </div>
    </div>
  )
})

/**
 * The human's own bubble. U4: attached images render as chips under the bubble (`url` is
 * server-signed on the history read; a missing url means the transient object expired — the
 * chip degrades to a labelled tile instead of a broken image). U5: each live chip can be
 * PROMOTED to the brand kit — the hover bookmark fires the workspace-scoped promote route;
 * content-hash dedupe on the server means a repeat click is a toast, not a duplicate row.
 */
function UserMessage({
  message,
  onPromoteAttachment,
}: {
  message: ChatMessageData
  onPromoteAttachment?: (path: string) => void | Promise<unknown>
}) {
  const [promotingPath, setPromotingPath] = useState<string | null>(null)
  const atts = Array.isArray((message.metadata as { attachments?: unknown } | undefined)?.attachments)
    ? ((message.metadata as { attachments: Array<{ path?: string; name?: string; url?: string }> }).attachments)
    : []
  return (
    <div className="flex flex-col items-end gap-1" data-message-id={message.id}>
      {message.senderName && (
        <span className="text-[11px] text-muted-foreground pr-1.5">{message.senderName}</span>
      )}
      {message.content && (
        <div className="max-w-[85%] px-4 py-3 bg-primary text-white rounded-2xl rounded-br-sm text-[13px] leading-relaxed">
          {message.content}
        </div>
      )}
      {atts.length > 0 && (
        <div className="flex flex-wrap justify-end gap-1.5 pr-0.5">
          {atts.map((a, i) =>
            a.url ? (
              <div key={`${a.path ?? i}`} className="relative group" title={a.name || 'Attached image'}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={a.url}
                  alt={a.name || 'Attached image'}
                  className="h-16 w-16 rounded-lg border border-black/10 object-cover"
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
                title={a.name || 'Attached image (expired)'}
                className="h-16 w-16 rounded-lg border border-black/10 bg-muted flex items-center justify-center text-[9px] text-muted-foreground text-center px-1"
              >
                expired
              </span>
            ),
          )}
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
      <div className="max-w-[85%] px-3.5 py-2.5 bg-card border border-black/10 rounded-xl text-xs text-muted-foreground">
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

function ToolCallMessage({
  messageId,
  content,
  metadata,
}: {
  messageId: string
  content: string
  metadata?: Record<string, unknown>
}) {
  const [expanded, setExpanded] = useState(false)
  const toolName = (metadata?.toolName as string) || ''

  // Live stream sends "Calling <tool>" then overwrites to "<tool>: Done" / "<tool>: Failed"; history
  // keeps "Calling <tool>" but is flagged `metadata.done` (a past turn is finished). Derive the state
  // from either, and the label from the tool name (present on both paths) so the operator reads a
  // plain phrase, never the raw tool name — and never a spinner that outlives the work.
  const failed = /:\s*Failed\s*$/.test(content)
  const done = /:\s*Done\s*$/.test(content) || metadata?.done === true
  const running = !done && !failed

  const base =
    TOOL_LABELS[toolName as AgentToolName] ??
    content.replace(/^Calling\s+/i, '').replace(/:\s*(Done|Failed)\s*$/i, '')
  const label = running ? `${base}…` : base

  const StateIcon = failed ? AlertCircle : done ? Check : Loader2
  const iconClass = failed
    ? 'text-destructive'
    : done
      ? 'text-teal-600'
      : 'text-primary animate-spin'

  // Sources a research turn pulled from the live web (carried on the tool result). Rendered as
  // clickable citation chips so the operator can see WHERE the info came from and verify it.
  const result = metadata?.result as { sources?: Source[] } | undefined
  const sources = Array.isArray(result?.sources) ? result!.sources! : []

  return (
    <div className="flex w-full max-w-[85%] flex-col items-start justify-start" data-message-id={messageId}>
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full px-3.5 py-2 bg-muted/50 border border-black/10 rounded-xl text-xs text-left"
      >
        <div className="flex items-center gap-2 text-muted-foreground">
          <StateIcon className={cn('h-3.5 w-3.5 flex-shrink-0', iconClass)} />
          <span className="font-medium">{label}</span>
          {metadata?.args != null &&
            (expanded ? (
              <ChevronDown className="h-3 w-3 ml-auto" />
            ) : (
              <ChevronRight className="h-3 w-3 ml-auto" />
            ))}
        </div>
        {expanded && metadata?.args != null && (
          <pre className="mt-2 text-[10px] text-muted-foreground bg-card rounded p-2 overflow-x-auto">
            {JSON.stringify(metadata.args, null, 2)}
          </pre>
        )}
      </button>
      <Citations sources={sources} />
    </div>
  )
}
