/**
 * Phase 2 — TTS synthesis orchestration for audio-lab experiments.
 * Handles chunking, per-segment synthesis, silence interleaving, and final stitching.
 */

import { chunkTextForTTS, prepareTTSText, concatenateWavBuffers, interleaveWithSilence } from '@/lib/ai/dashscope-tts'
import { getTTSInstructions } from '@/lib/ai'
import { isPodcastScriptOutput } from '@/types/audio-content'
import type { AudioScriptOutput, PodcastScriptOutput } from '@/types/audio-content'
import type { TTSProvider } from './tts-providers/types'
import type { AudioLabConfig } from './config'

/** Default silence gap per format (matches production behavior) */
const DEFAULT_SILENCE: Record<string, number> = {
  'Audio Short': 0.75,
  'Audio Essay': 1.0,
  'Podcast (2-person, 5-10 min)': 0.5,
}

export interface SynthesisResult {
  audioBuffer: ArrayBuffer
  totalSegments: number
  totalChunks: number
  durationMs: number
}

export async function synthesizeAudio(
  script: AudioScriptOutput | PodcastScriptOutput,
  config: AudioLabConfig,
  provider: TTSProvider,
  formatName: string,
): Promise<SynthesisResult> {
  const chunkSize = config.tts.chunkSize || provider.defaultChunkSize
  const silenceGap = config.tts.silenceGapSeconds ?? DEFAULT_SILENCE[formatName] ?? 0.75
  const ttsInstructions = getTTSInstructions(formatName)

  const isPodcast = isPodcastScriptOutput(script)
  const startTime = Date.now()

  const allSegmentBuffers: ArrayBuffer[] = []
  let totalChunks = 0
  let segmentIndex = 0

  if (isPodcast) {
    const podcastScript = script as PodcastScriptOutput
    const totalTurns = podcastScript.script.segments.reduce((acc, seg) => acc + seg.dialogue.length, 0)

    for (const segment of podcastScript.script.segments) {
      for (const turn of segment.dialogue) {
        segmentIndex++
        const voiceId = turn.speaker === 'HOST' ? config.tts.voice : config.tts.guestVoice
        const instructions = turn.tts_instructions || ttsInstructions
        const buffer = await synthesizeText(
          turn.text, voiceId, chunkSize, instructions, provider,
          `segment ${segmentIndex}/${totalTurns} (${turn.speaker})`
        )
        totalChunks += buffer.chunks
        allSegmentBuffers.push(buffer.audio)
      }
    }
  } else {
    const audioScript = script as AudioScriptOutput
    const totalSegs = audioScript.script.segments.length

    for (const segment of audioScript.script.segments) {
      segmentIndex++
      const instructions = segment.tts_instructions || ttsInstructions
      const buffer = await synthesizeText(
        segment.script, config.tts.voice, chunkSize, instructions, provider,
        `segment ${segmentIndex}/${totalSegs} (${segment.segment_name})`
      )
      totalChunks += buffer.chunks
      allSegmentBuffers.push(buffer.audio)
    }
  }

  // Interleave silence and stitch
  console.log(`[TTS] Stitching ${allSegmentBuffers.length} segments with ${silenceGap}s gaps...`)
  const withSilence = interleaveWithSilence(allSegmentBuffers, silenceGap)
  const finalBuffer = withSilence.length === 1
    ? withSilence[0]
    : concatenateWavBuffers(withSilence)

  const durationMs = Date.now() - startTime
  const fileSizeMB = (finalBuffer.byteLength / (1024 * 1024)).toFixed(1)
  console.log(`[TTS] Final audio: ${fileSizeMB} MB (synthesized in ${(durationMs / 1000).toFixed(1)}s)`)

  return {
    audioBuffer: finalBuffer,
    totalSegments: allSegmentBuffers.length,
    totalChunks,
    durationMs,
  }
}

async function synthesizeText(
  text: string,
  voiceId: string,
  chunkSize: number,
  ttsInstructions: string | undefined,
  provider: TTSProvider,
  label: string,
): Promise<{ audio: ArrayBuffer; chunks: number }> {
  const cleanText = prepareTTSText(text)
  const chunks = chunkTextForTTS(cleanText, chunkSize)

  const start = Date.now()
  process.stdout.write(`[TTS] Synthesizing ${label} (${chunks.length} chunk${chunks.length > 1 ? 's' : ''})...`)

  const chunkBuffers: ArrayBuffer[] = []
  for (const chunk of chunks) {
    const buffer = await provider.synthesize(chunk, voiceId, { instructions: ttsInstructions })
    chunkBuffers.push(buffer)
  }

  const audio = chunkBuffers.length === 1
    ? chunkBuffers[0]
    : concatenateWavBuffers(chunkBuffers)

  const elapsed = ((Date.now() - start) / 1000).toFixed(1)
  console.log(` done (${elapsed}s)`)

  return { audio, chunks: chunks.length }
}

/**
 * Estimate the number of TTS API calls without making them.
 * Useful for --dry-run mode.
 */
export function estimateTTSCalls(
  script: AudioScriptOutput | PodcastScriptOutput,
  chunkSize: number,
): { segments: number; estimatedChunks: number } {
  const isPodcast = isPodcastScriptOutput(script)
  let segments = 0
  let totalChars = 0

  if (isPodcast) {
    const ps = script as PodcastScriptOutput
    for (const seg of ps.script.segments) {
      for (const turn of seg.dialogue) {
        segments++
        totalChars += turn.text.length
      }
    }
  } else {
    const as = script as AudioScriptOutput
    for (const seg of as.script.segments) {
      segments++
      totalChars += seg.script.length
    }
  }

  const estimatedChunks = Math.ceil(totalChars / chunkSize)
  return { segments, estimatedChunks }
}
