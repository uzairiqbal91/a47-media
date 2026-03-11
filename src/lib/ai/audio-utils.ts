/**
 * Provider-agnostic audio utilities for WAV manipulation and text chunking.
 *
 * These are shared across all TTS providers (DashScope, ElevenLabs).
 * Previously lived in dashscope-tts.ts; extracted for proper module separation.
 */

/**
 * Concatenate multiple WAV buffers into a single valid WAV file.
 * Strips headers from subsequent files and rewrites the combined header.
 * Assumes all WAV files share the same format (sample rate, bit depth, channels).
 */
export function concatenateWavBuffers(buffers: ArrayBuffer[]): ArrayBuffer {
  if (buffers.length === 0) throw new Error('No WAV buffers to concatenate')
  if (buffers.length === 1) return buffers[0]

  const WAV_HEADER_SIZE = 44

  // Extract raw audio data (skip 44-byte header) from each buffer
  const audioChunks = buffers.map(buf => {
    const view = new Uint8Array(buf)
    // Verify it's a WAV file (starts with "RIFF")
    if (view[0] !== 0x52 || view[1] !== 0x49 || view[2] !== 0x46 || view[3] !== 0x46) {
      // Not a standard WAV — return entire buffer as-is
      return view
    }
    return view.slice(WAV_HEADER_SIZE)
  })

  const totalDataSize = audioChunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)

  // Copy the header from the first WAV file and update sizes
  const firstHeader = new Uint8Array(buffers[0]).slice(0, WAV_HEADER_SIZE)
  const result = new Uint8Array(WAV_HEADER_SIZE + totalDataSize)

  // Copy header
  result.set(firstHeader, 0)

  // Update RIFF chunk size (bytes 4-7): total file size - 8
  const riffSize = WAV_HEADER_SIZE + totalDataSize - 8
  result[4] = riffSize & 0xff
  result[5] = (riffSize >> 8) & 0xff
  result[6] = (riffSize >> 16) & 0xff
  result[7] = (riffSize >> 24) & 0xff

  // Update data sub-chunk size (bytes 40-43): total audio data size
  result[40] = totalDataSize & 0xff
  result[41] = (totalDataSize >> 8) & 0xff
  result[42] = (totalDataSize >> 16) & 0xff
  result[43] = (totalDataSize >> 24) & 0xff

  // Copy all audio data chunks after the header
  let offset = WAV_HEADER_SIZE
  for (const chunk of audioChunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }

  return result.buffer
}

/**
 * Generate a WAV-compatible silence buffer of a given duration.
 * Reads format info (sample rate, channels, bit depth) from a reference WAV buffer
 * so the silence matches the TTS output format exactly.
 */
export function generateSilence(referenceWav: ArrayBuffer, durationSeconds: number): ArrayBuffer {
  const view = new DataView(referenceWav)

  // Read format from WAV header
  const numChannels = view.getUint16(22, true)
  const sampleRate = view.getUint32(24, true)
  const bitsPerSample = view.getUint16(34, true)

  const bytesPerSample = bitsPerSample / 8
  const dataSize = Math.round(sampleRate * numChannels * bytesPerSample * durationSeconds)

  // Build a minimal WAV file with silence (zero-filled data)
  const WAV_HEADER_SIZE = 44
  const buffer = new ArrayBuffer(WAV_HEADER_SIZE + dataSize)
  const out = new DataView(buffer)
  const bytes = new Uint8Array(buffer)

  // Copy the 44-byte header from the reference WAV (preserves format fields)
  bytes.set(new Uint8Array(referenceWav, 0, WAV_HEADER_SIZE))

  // Fix RIFF chunk size
  out.setUint32(4, WAV_HEADER_SIZE + dataSize - 8, true)
  // Fix data sub-chunk size
  out.setUint32(40, dataSize, true)

  // Data portion is already zero-filled (silence)
  return buffer
}

/**
 * Interleave silence buffers between segment buffers.
 * Returns a new array with silence inserted between each pair of segments.
 */
export function interleaveWithSilence(
  segmentBuffers: ArrayBuffer[],
  silenceDurationSeconds = 0.75
): ArrayBuffer[] {
  if (segmentBuffers.length <= 1) return segmentBuffers

  const silence = generateSilence(segmentBuffers[0], silenceDurationSeconds)
  const result: ArrayBuffer[] = []

  for (let i = 0; i < segmentBuffers.length; i++) {
    result.push(segmentBuffers[i])
    if (i < segmentBuffers.length - 1) {
      result.push(silence)
    }
  }

  return result
}

/**
 * Split text into chunks that fit within a TTS provider's character limit.
 * Splits at sentence boundaries when possible.
 */
export function chunkTextForTTS(text: string, maxChars = 500): string[] {
  if (text.length <= maxChars) return [text]

  const chunks: string[] = []
  let remaining = text

  while (remaining.length > 0) {
    if (remaining.length <= maxChars) {
      chunks.push(remaining)
      break
    }

    // Find the last sentence boundary within the limit
    const segment = remaining.slice(0, maxChars)
    const lastSentenceEnd = Math.max(
      segment.lastIndexOf('. '),
      segment.lastIndexOf('! '),
      segment.lastIndexOf('? '),
    )

    let splitAt: number
    if (lastSentenceEnd > maxChars * 0.3) {
      // Split at sentence boundary (add 2 to include the punctuation and space)
      splitAt = lastSentenceEnd + 2
    } else {
      // Fallback: split at last space
      const lastSpace = segment.lastIndexOf(' ')
      splitAt = lastSpace > 0 ? lastSpace + 1 : maxChars
    }

    chunks.push(remaining.slice(0, splitAt).trim())
    remaining = remaining.slice(splitAt).trim()
  }

  return chunks
}
