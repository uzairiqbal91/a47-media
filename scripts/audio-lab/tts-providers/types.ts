/**
 * TTS Provider interface for audio-lab CLI.
 * Providers must return WAV-compatible ArrayBuffers (44-byte header + PCM data).
 */

export interface TTSOptions {
  instructions?: string
  model?: string
}

export interface TTSProvider {
  name: string
  defaultChunkSize: number
  synthesize(text: string, voiceId: string, options?: TTSOptions): Promise<ArrayBuffer>
  listVoices?(): Promise<{ id: string; name: string }[]>
}
