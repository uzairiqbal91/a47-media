/**
 * ENG-212 — collapse consecutive tool rows into one accordion row.
 *
 * A multi-tool turn otherwise renders one bubble per tool call, so the operator reads a stack of
 * raw function names instead of the answer. This groups each RUN of adjacent `tool_call` rows into
 * a single `tool_group` row carrying its steps.
 *
 * Ported from `cursor/eng-188-agent-chat-revamp-d87a`, which was written against the pre-ENG-214
 * parser. Two things changed with `useChat`: the incremental `upsertToolGroupStep` is gone (the SDK
 * hands us the whole list every render, so the grouping is re-derived rather than patched), and this
 * therefore runs on the LIVE turn as well as on history — which is why `done` is derived from the
 * steps rather than assumed true.
 */

import { TOOL_LABELS } from '@/lib/agent/tool-labels'
import type { AgentToolName } from '@/lib/agent/tool-registry'

import type { ChatMessageData } from './ChatMessage'
import { OPERATOR_STEP_FAILURE_TEXT } from './chat-ui-messages'

export type ToolGroupStep = {
  toolCallId: string
  toolName: string
  /**
   * Operator-facing phrase, resolved once at conversion. Carried on the step rather than looked up
   * at render because `toolName` is not guaranteed: older persisted rows have only the display
   * string, and `TOOL_LABELS[''] ?? ''` renders a blank row. `ToolCallMessage` already had this
   * fallback — grouping must not lose it.
   */
  label: string
  /** What this step is working on — the topic, keywords, outlets, url host. Absent when unmapped. */
  detail?: string
  status: 'running' | 'done' | 'failed'
  /** The tool's raw input, shown as "Parameters" when a step is drilled into. */
  args?: unknown
  result?: unknown
  errorText?: string
  success?: boolean
}

/**
 * Reads a row's outcome back off its rendered text.
 *
 * `chat-ui-messages.ts` encodes tool state into `content` (`"Calling x"` / `"x: Done"` /
 * `"x: Failed"`) because `ToolCallMessage` derives its icon by the same regex — ENG-214 kept those
 * strings byte-compatible for exactly this reason. History takes the other route: a past turn's rows
 * keep `"Calling x"` but carry `metadata.done`, so either signal alone is incomplete.
 */
export function toolStepFromMessage(m: ChatMessageData): ToolGroupStep {
  const toolName = (m.metadata?.toolName as string) || ''
  const failed = /:\s*Failed\s*$/.test(m.content) || m.metadata?.success === false
  const done = !failed && (/:\s*Done\s*$/.test(m.content) || m.metadata?.done === true)
  const storedError = typeof m.metadata?.errorText === 'string' ? m.metadata.errorText : undefined
  // History chips persist success/content and not the operator sentence. A failed step still says
  // the same thing the live stream says. A refused approval stays a cross with no sentence.
  const errorText = storedError
    ?? (failed && m.metadata?.denied !== true ? OPERATOR_STEP_FAILURE_TEXT : undefined)
  return {
    toolCallId: (m.metadata?.toolCallId as string) || m.id,
    toolName,
    label: labelForToolName(toolName, m.content),
    detail: toolStepDetail(toolName, m.metadata?.args, m.metadata?.result),
    status: failed ? 'failed' : done ? 'done' : 'running',
    args: m.metadata?.args,
    result: m.metadata?.result,
    errorText,
    success: m.metadata?.success as boolean | undefined,
  }
}

/**
 * The tool's operator-facing phrase. Falls back to the display string with its framing stripped,
 * then to the raw name — same chain `ToolCallMessage` uses, so an ungrouped and a grouped row read
 * identically.
 */
export function labelForToolName(toolName: string, content = ''): string {
  return (
    (TOOL_LABELS[toolName as AgentToolName] ??
      content.replace(/^Calling\s+/i, '').replace(/:\s*(Done|Failed)\s*$/i, '').trim()) || toolName
  )
}

/**
 * The sources a tool result cited, wherever the executor put them.
 *
 * Every tool in `agent-tools.ts` returns the envelope `{ success, data: { … } }`, so a research
 * turn's citations live at `result.data.sources`. The panel read `result.sources` — one level too
 * shallow — which is why the chips silently never rendered. Both spellings are accepted because the
 * unwrapped shape is what the tests and any future non-enveloped tool would produce.
 */
export function sourcesFromToolResult(result: unknown): { url: string }[] {
  const r = result as { sources?: unknown; data?: { sources?: unknown } } | undefined
  const found = r?.data?.sources ?? r?.sources
  return Array.isArray(found) ? (found as { url: string }[]) : []
}

/**
 * ENG-482 — the scan's outcome, in the operator's words.
 *
 * Reads the same `{ success, data }` envelope as `sourcesFromToolResult`. "Found nothing" and
 * "cannot be read" are RESULTS, not errors, and the step line has to distinguish them: a scan that
 * quietly renders as a bare platform name is the silent-empty failure this feature exists to avoid.
 */
export function scanStatusFromToolResult(result: unknown): string | undefined {
  const r = result as { status?: unknown; data?: { status?: unknown; topics?: unknown } } | undefined
  const status = r?.data?.status ?? r?.status
  if (status === 'platform_unreadable') return 'cannot be read'
  if (status === 'no_subject') return 'nothing to scan'
  if (status === 'nothing_found') return 'nothing found'
  // Distinct from "nothing found" on purpose: topics existed, none could be evidenced.
  if (status === 'uncorroborated') return 'found, but unverifiable'
  if (status === 'found') {
    const topics = r?.data?.topics
    const count = Array.isArray(topics) ? topics.length : 0
    return count === 1 ? '1 lead' : `${count} leads`
  }
  return undefined
}

/** Longest subject shown next to a step label before it is cut — a step is one line, not a blurb. */
const DETAIL_MAX_CHARS = 60

function trim(value: unknown, max = DETAIL_MAX_CHARS): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim().replace(/\s+/g, ' ')
  if (!text) return undefined
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** Readable host for a url arg (https://www.youtube.com/watch… → youtube.com). */
function host(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    return new URL(value).hostname.replace(/^www\./, '')
  } catch {
    return undefined
  }
}

/**
 * What a step is working ON — the subject beside the verb.
 *
 * Keyed off the tool's OWN argument names (`src/lib/agent/tool-registrations.ts`), because there is
 * no shared "subject" field: research takes `topic`, article search takes `keywords`, video takes
 * `prompt`. Anything unmapped returns undefined and the step renders as the plain label it did
 * before — an unknown tool must degrade to less detail, never to a dumped JSON blob.
 *
 * Ids are deliberately NOT surfaced: "content_output_id: 3f9c…" tells the operator nothing.
 */
export function toolStepDetail(toolName: string, args: unknown, result?: unknown): string | undefined {
  const a = (args ?? {}) as Record<string, unknown>

  switch (toolName) {
    case 'research_topic': {
      // Once sources come back, the outlets ARE the answer to "researching from where?".
      const hosts = Array.from(
        new Set(sourcesFromToolResult(result).map((s) => host(s?.url)).filter(Boolean)),
      )
      if (hosts.length) {
        const shown = hosts.slice(0, 3).join(', ')
        return hosts.length > 3 ? `${shown} +${hosts.length - 3} more` : shown
      }
      return trim(a.topic)
    }
    /**
     * ENG-482 — the step line must not read like research. Once the scan settles, what the operator
     * needs to see is the platform and the honest outcome, because "found nothing" and "cannot be
     * read" are different answers and both are correct results, not failures.
     */
    case 'scan_trending': {
      const platform = trim(a.platform)
      const status = scanStatusFromToolResult(result)
      if (!platform) return status
      return status ? `${platform} · ${status}` : platform
    }
    /**
     * ENG-577 — the account, and the window it actually read. The window is worth the characters:
     * the operator asked for one number and the server may have clamped it to another, and a step
     * line showing the request rather than the result is how "the last 24 hours" quietly becomes a
     * claim about 48.
     */
    case 'read_social_account': {
      const account = trim(a.account)
      const hours = typeof a.window_hours === 'number' ? `${a.window_hours}h` : undefined
      return [account, hours].filter(Boolean).join(' · ') || undefined
    }
    case 'search_articles':
      return trim(a.keywords)
    case 'generate_full_pipeline':
      return trim(a.format_description) ?? trim(a.modality)
    case 'generate_video':
      return trim(a.prompt)
    case 'publish_content':
      return Array.isArray(a.platforms) ? trim(a.platforms.join(', ')) : undefined
    case 'review_content':
      return trim(a.action)
    case 'list_content_feed':
      return trim([a.status, a.format].filter(Boolean).join(' · '))
    case 'read_image_url':
    case 'read_social_post':
    case 'watch_video':
    case 'find_video_stills':
      return host(a.url)
    case 'complete_task':
      return trim(a.summary)
    case 'remember_desk_habit':
      return trim(a.candidate)
    default:
      return undefined
  }
}

/** Running label for the group header — current step, or a count once everything has settled. */
export function toolGroupHeader(steps: ToolGroupStep[]): string {
  const running = steps.find((s) => s.status === 'running')
  if (running) return `${running.label}…`
  if (steps.length === 1) return steps[0].label
  return `Worked through ${steps.length} steps`
}

/**
 * Collapses each run of adjacent `tool_call` rows into one `tool_group` row.
 *
 * Only `tool_call` rows are touched: text bubbles, status rows, errors and the client-only
 * `done-*` completion notes pass through untouched and in place, so a note landing between two
 * tool calls correctly splits them into two groups rather than being swallowed.
 */
export function groupToolMessagesForDisplay(messages: ChatMessageData[]): ChatMessageData[] {
  const result: ChatMessageData[] = []
  let i = 0
  while (i < messages.length) {
    if (messages[i].messageType !== 'tool_call') {
      result.push(messages[i])
      i++
      continue
    }
    const firstId = messages[i].id
    const steps: ToolGroupStep[] = []
    while (i < messages.length && messages[i].messageType === 'tool_call') {
      steps.push(toolStepFromMessage(messages[i]))
      i++
    }
    result.push({
      id: `tool-group-${firstId}`,
      role: 'agent',
      messageType: 'tool_group',
      content: toolGroupHeader(steps),
      // Derived, not assumed: this runs on the live turn too, where a group is still moving.
      metadata: { steps, done: steps.every((s) => s.status !== 'running') },
    })
  }
  return result
}
