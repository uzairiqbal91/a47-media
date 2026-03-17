'use client'

import { cn } from '@/lib/utils'
import {
  Check,
  Loader2,
  AlertCircle,
  Wrench,
  ChevronDown,
  ChevronRight,
} from 'lucide-react'
import { useState } from 'react'

export interface ChatMessageData {
  id: string
  role: 'user' | 'agent' | 'system'
  messageType: 'text' | 'status' | 'content_preview' | 'error' | 'tool_call'
  content: string
  metadata?: Record<string, unknown>
  createdAt?: string
}

interface ChatMessageProps {
  message: ChatMessageData
}

export function ChatMessage({ message }: ChatMessageProps) {
  if (message.messageType === 'status') {
    return <StatusMessage content={message.content} />
  }

  if (message.messageType === 'error') {
    return <ErrorMessage content={message.content} />
  }

  if (message.messageType === 'tool_call') {
    return (
      <ToolCallMessage
        content={message.content}
        metadata={message.metadata}
      />
    )
  }

  // Text messages
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] px-4 py-3 bg-primary text-white rounded-2xl rounded-br-sm text-[13px] leading-relaxed">
          {message.content}
        </div>
      </div>
    )
  }

  // Agent text message
  return (
    <div className="flex justify-start">
      <div className="max-w-[85%] px-4 py-3 bg-white border border-black/10 rounded-2xl rounded-bl-sm text-[13px] leading-relaxed whitespace-pre-wrap">
        {message.content}
      </div>
    </div>
  )
}

function StatusMessage({ content }: { content: string }) {
  // Try to parse as structured status (multiple steps)
  let steps: Array<{ text: string; done: boolean }> = []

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
    <div className="flex justify-start">
      <div className="max-w-[85%] px-3.5 py-2.5 bg-white border border-black/10 rounded-xl text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
          <span>{content}</span>
        </div>
      </div>
    </div>
  )
}

function ErrorMessage({ content }: { content: string }) {
  return (
    <div className="flex justify-start">
      <div className="max-w-[85%] px-3.5 py-2.5 bg-destructive/5 border border-destructive/20 rounded-xl text-xs text-destructive flex items-center gap-2">
        <AlertCircle className="h-3.5 w-3.5 flex-shrink-0" />
        <span>{content}</span>
      </div>
    </div>
  )
}

function ToolCallMessage({
  content,
  metadata,
}: {
  content: string
  metadata?: Record<string, unknown>
}) {
  const [expanded, setExpanded] = useState(false)
  const toolName = (metadata?.toolName as string) || 'tool'

  return (
    <div className="flex justify-start">
      <button
        onClick={() => setExpanded(!expanded)}
        className="max-w-[85%] px-3.5 py-2 bg-muted/50 border border-black/10 rounded-xl text-xs text-left w-full"
      >
        <div className="flex items-center gap-2 text-muted-foreground">
          <Wrench className="h-3.5 w-3.5 flex-shrink-0" />
          <span className="font-medium">{content}</span>
          {expanded ? (
            <ChevronDown className="h-3 w-3 ml-auto" />
          ) : (
            <ChevronRight className="h-3 w-3 ml-auto" />
          )}
        </div>
        {expanded && metadata?.args != null && (
          <pre className="mt-2 text-[10px] text-muted-foreground bg-white rounded p-2 overflow-x-auto">
            {JSON.stringify(metadata.args, null, 2)}
          </pre>
        )}
      </button>
    </div>
  )
}
