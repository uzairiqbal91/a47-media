'use client'

import { StockVoiceCatalog } from './StockVoiceCatalog'
import { VoiceManager } from './VoiceManager'

export function VoicesHub() {
  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-display font-bold text-foreground">Voices</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Manage stock voice previews and your cloned voices in one place.
        </p>
      </div>

      <StockVoiceCatalog
        provider="dashscope"
        title="DashScope (Qwen3-TTS)"
        description="Stock voices from Alibaba DashScope with instruction-based tone control."
      />

      <StockVoiceCatalog
        provider="elevenlabs"
        title="ElevenLabs"
        description="High-quality pre-made voices from ElevenLabs for broadcast-ready audio."
      />

      <section className="space-y-4">
        <div>
          <h3 className="text-lg font-display font-semibold text-foreground">My Cloned Voices</h3>
          <p className="text-sm text-muted-foreground">
            Create, manage, and remove your custom cloned voices.
          </p>
        </div>

        <VoiceManager />
      </section>
    </div>
  )
}
