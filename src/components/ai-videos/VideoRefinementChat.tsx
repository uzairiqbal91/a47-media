'use client'

import { motion } from 'motion/react'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { useRefinementChat, RefinementChatMessages } from './useRefinementChat'

interface VideoRefinementChatProps {
  video: AiVideoGeneration
  onComplete: (prompt: string, options: Record<string, unknown>, action: 'prefill' | 'generate') => void
  onBack: () => void
  availableSlots: number
}

export function VideoRefinementChat({ video, onComplete, onBack, availableSlots }: VideoRefinementChatProps) {
  const chat = useRefinementChat({ video, enableAnalysis: false })

  return (
    <motion.div
      initial={{ y: '100%', opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: '100%', opacity: 0 }}
      transition={{ duration: 0.3, ease: [0.23, 1, 0.32, 1] }}
      className="absolute inset-x-0 bottom-0 z-30 mx-4 lg:mx-6 max-w-4xl lg:mx-auto flex flex-col max-h-[70vh] bg-card border border-border rounded-t-2xl shadow-lg"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          className="p-1 rounded hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
          aria-label="Back to form"
        >
          <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-foreground">Refine Prompt</h3>
          <p className="text-[10px] text-muted-foreground truncate">{video.prompt}</p>
        </div>
      </div>

      <RefinementChatMessages
        messages={chat.messages}
        isTyping={chat.isTyping}
        isAnalyzing={chat.isAnalyzing}
        turnCount={chat.turnCount}
        input={chat.input}
        messagesEndRef={chat.messagesEndRef}
        textareaRef={chat.textareaRef}
        availableSlots={availableSlots}
        onSend={chat.sendMessage}
        onInputChange={chat.handleInputChange}
        onUsePrompt={(prompt) => onComplete(prompt, video.options, 'prefill')}
        onGenerateNow={(prompt) => onComplete(prompt, video.options, 'generate')}
      />
    </motion.div>
  )
}
