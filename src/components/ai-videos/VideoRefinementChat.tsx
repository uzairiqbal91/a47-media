'use client'

import { ChevronLeft } from 'lucide-react'
import type { AiVideoGeneration } from '@/lib/ai/ai-video-models'
import { useRefinementChat, RefinementChatMessages } from './useRefinementChat'

interface VideoRefinementChatProps {
  video: AiVideoGeneration
  onComplete: (prompt: string, options: Record<string, unknown>, action: 'prefill' | 'generate', frameBase64?: string) => void
  onBack: () => void
  availableSlots: number
}

export function VideoRefinementChat({ video, onComplete, onBack, availableSlots }: VideoRefinementChatProps) {
  const chat = useRefinementChat({ video, enableAnalysis: false })

  const isSwapEligible = video.status === 'completed'
    && !!video.model?.includes('seedance')

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          className="p-1 rounded hover:bg-muted transition-colors text-muted-foreground hover:text-foreground"
          aria-label="Back to form"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-foreground">Refine Prompt</h3>
          <p className="text-xs text-muted-foreground truncate">{video.prompt}</p>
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
        capturedFrames={chat.capturedFrames}
        selectedFrameIndex={chat.selectedFrameIndex}
        onSelectFrame={chat.setSelectedFrameIndex}
        onSend={chat.sendMessage}
        onInputChange={chat.handleInputChange}
        onUsePrompt={(prompt) => onComplete(prompt, video.options, 'prefill')}
        onGenerateNow={(prompt, frameBase64) => onComplete(prompt, video.options, 'generate', frameBase64)}
        swapFrameConfig={isSwapEligible ? {
          videoUrl: video.video_url || '',
          videoId: video.id,
          isEligible: true,
        } : undefined}
        onSwapFrameGenerate={isSwapEligible ? (prompt, frameUrl) => {
          onComplete(prompt, { ...video.options, firstFrameUrl: frameUrl }, 'generate')
        } : undefined}
      />
    </div>
  )
}
