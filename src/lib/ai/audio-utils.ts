/**
 * Provider-agnostic audio utilities for WAV manipulation and text chunking.
 *
 * These are shared across all TTS providers (DashScope, ElevenLabs).
 * Previously lived in dashscope-tts.ts; extracted for proper module separation.
 */

const PCM_WAV_HEADER_BYTES = 44

export interface PcmWavInfo {
  audioFormat: 1
  channels: number
  sampleRate: number
  byteRate: number
  blockAlign: number
  bitsPerSample: number
  dataOffset: number
  dataSize: number
}

function fourCc(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3])
}

/**
 * Parse the format and payload coordinates of an uncompressed PCM WAV file.
 *
 * Strict about FORMAT, tolerant about LENGTH — and the split is deliberate. A wrong `fmt` chunk
 * means we would emit garbage audio, so those stay hard errors. Declared *sizes*, by contrast, are
 * routinely wrong in the wild and in ways that cost the caller nothing: a streaming provider cannot
 * know the total length up front and writes a sentinel, and some encoders leave a trailing byte
 * after the RIFF chunk. This function gates every live synthesis path (`synthesizeAudio`,
 * `generate-narration`, `render-scenes`, `studio-voice-synthesis`) AFTER the user has been charged,
 * so refusing a buffer whose audio is perfectly readable would turn a cosmetic header quirk into a
 * failed, charged-then-refunded generation.
 */
export function parsePcmWav(buffer: ArrayBuffer): PcmWavInfo {
  if (buffer.byteLength < 12) throw new Error('Invalid PCM WAV: header is incomplete')

  const bytes = new Uint8Array(buffer)
  const view = new DataView(buffer)
  if (fourCc(bytes, 0) !== 'RIFF' || fourCc(bytes, 8) !== 'WAVE') {
    throw new Error('Invalid PCM WAV: RIFF/WAVE header is missing')
  }
  // Clamp rather than compare: a declared size LARGER than the buffer is the streaming sentinel case,
  // and one SMALLER is trailing slop we simply ignore. Per-chunk bounds below still reject a file
  // whose structure is genuinely broken.
  const riffEnd = Math.min(8 + view.getUint32(4, true), buffer.byteLength)

  let format: Omit<PcmWavInfo, 'dataOffset' | 'dataSize'> | null = null
  let dataOffset = -1
  let dataSize = -1
  let dataTruncated = false

  let offset = 12
  while (offset + 8 <= riffEnd) {
    const chunkId = fourCc(bytes, offset)
    const chunkSize = view.getUint32(offset + 4, true)
    const payloadOffset = offset + 8
    const available = riffEnd - payloadOffset
    const usableSize = Math.min(chunkSize, available)

    if (chunkId === 'fmt ') {
      if (format !== null) throw new Error('Invalid PCM WAV: duplicate fmt chunk')
      if (usableSize < 16) throw new Error('Invalid PCM WAV: fmt chunk is incomplete')
      const audioFormat = view.getUint16(payloadOffset, true)
      if (audioFormat !== 1) throw new Error('Invalid PCM WAV: only uncompressed PCM WAV is supported')
      format = {
        audioFormat,
        channels: view.getUint16(payloadOffset + 2, true),
        sampleRate: view.getUint32(payloadOffset + 4, true),
        byteRate: view.getUint32(payloadOffset + 8, true),
        blockAlign: view.getUint16(payloadOffset + 12, true),
        bitsPerSample: view.getUint16(payloadOffset + 14, true),
      }
    } else if (chunkId === 'data') {
      if (dataOffset !== -1) throw new Error('Invalid PCM WAV: duplicate data chunk')
      dataOffset = payloadOffset
      dataSize = usableSize
      dataTruncated = chunkSize > available
    }

    // Nothing readable follows a chunk that already runs past the end of what we hold.
    if (chunkSize > available) break
    offset = payloadOffset + chunkSize + (chunkSize % 2)
  }

  if (!format) throw new Error('Invalid PCM WAV: fmt chunk is missing')
  if (dataOffset === -1) throw new Error('Invalid PCM WAV: data chunk is missing')
  if (
    format.channels < 1
    || format.sampleRate < 1
    || format.bitsPerSample < 1
    || format.bitsPerSample % 8 !== 0
  ) {
    throw new Error('Invalid PCM WAV: format values are invalid')
  }

  const expectedBlockAlign = format.channels * (format.bitsPerSample / 8)
  const expectedByteRate = format.sampleRate * expectedBlockAlign
  if (format.blockAlign !== expectedBlockAlign || format.byteRate !== expectedByteRate) {
    throw new Error('Invalid PCM WAV: PCM data layout is inconsistent')
  }
  if (dataSize % format.blockAlign !== 0) {
    // A stream cut mid-frame loses at most one frame; a DECLARED size that is misaligned is a real
    // format error, because the writer told us a length it could not have produced.
    if (!dataTruncated) throw new Error('Invalid PCM WAV: data chunk is not frame-aligned')
    dataSize -= dataSize % format.blockAlign
  }
  if (dataTruncated) {
    // Only the TRUNCATED case has to hold a frame. A file that declares zero data bytes and has zero
    // is legal and always parsed here — `generateSilence(ref, 0)` produces exactly that — so this must
    // not become a blanket non-empty check.
    if (dataSize < format.blockAlign) {
      throw new Error('Invalid PCM WAV: truncated data chunk holds no complete audio frame')
    }
    // Never silent: accepting short audio is the right call on a path the user has already paid for,
    // but a buffer that is short by more than a rounding error is a provider incident, not a quirk.
    console.warn(
      '[audio-utils] PCM WAV data chunk is shorter than declared — using the frames actually present:',
      { declaredBytes: view.getUint32(dataOffset - 4, true), usableBytes: dataSize },
    )
  }

  return { ...format, dataOffset, dataSize }
}

/** Fractional audio duration from the WAV's declared byte rate and data bytes. */
export function wavDurationSec(buffer: ArrayBuffer): number {
  const wav = parsePcmWav(buffer)
  return wav.dataSize / wav.byteRate
}

function formatsMatch(first: PcmWavInfo, next: PcmWavInfo): boolean {
  return first.audioFormat === next.audioFormat
    && first.channels === next.channels
    && first.sampleRate === next.sampleRate
    && first.byteRate === next.byteRate
    && first.blockAlign === next.blockAlign
    && first.bitsPerSample === next.bitsPerSample
}

function writeFourCc(bytes: Uint8Array, offset: number, value: string): void {
  for (let index = 0; index < 4; index++) bytes[offset + index] = value.charCodeAt(index)
}

function createPcmWav(format: PcmWavInfo, dataSize: number): ArrayBuffer {
  const result = new ArrayBuffer(PCM_WAV_HEADER_BYTES + dataSize + (dataSize % 2))
  const bytes = new Uint8Array(result)
  const view = new DataView(result)

  writeFourCc(bytes, 0, 'RIFF')
  view.setUint32(4, result.byteLength - 8, true)
  writeFourCc(bytes, 8, 'WAVE')
  writeFourCc(bytes, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, format.audioFormat, true)
  view.setUint16(22, format.channels, true)
  view.setUint32(24, format.sampleRate, true)
  view.setUint32(28, format.byteRate, true)
  view.setUint16(32, format.blockAlign, true)
  view.setUint16(34, format.bitsPerSample, true)
  writeFourCc(bytes, 36, 'data')
  view.setUint32(40, dataSize, true)
  return result
}

/** Concatenate only format-compatible PCM WAV payloads into one canonical WAV. */
export function concatenateWavBuffers(buffers: ArrayBuffer[]): ArrayBuffer {
  if (buffers.length === 0) throw new Error('No WAV buffers to concatenate')

  const parsed = buffers.map(parsePcmWav)
  const format = parsed[0]
  if (parsed.some((wav) => !formatsMatch(format, wav))) {
    throw new Error('PCM WAV format mismatch: chunks cannot be concatenated')
  }

  const totalDataSize = parsed.reduce((sum, wav) => sum + wav.dataSize, 0)
  const result = createPcmWav(format, totalDataSize)
  const bytes = new Uint8Array(result)

  let outputOffset = PCM_WAV_HEADER_BYTES
  for (let index = 0; index < buffers.length; index++) {
    const wav = parsed[index]
    bytes.set(new Uint8Array(buffers[index], wav.dataOffset, wav.dataSize), outputOffset)
    outputOffset += wav.dataSize
  }

  return result
}

/**
 * Generate a WAV-compatible silence buffer of a given duration.
 * Reads format info (sample rate, channels, bit depth) from a reference WAV buffer
 * so the silence matches the TTS output format exactly.
 */
export function generateSilence(referenceWav: ArrayBuffer, durationSeconds: number): ArrayBuffer {
  const format = parsePcmWav(referenceWav)
  const frames = Math.round(format.sampleRate * durationSeconds)
  return createPcmWav(format, frames * format.blockAlign)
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
  if (!Number.isInteger(maxChars) || maxChars < 2) {
    throw new RangeError('TTS maxChars must be an integer of at least 2')
  }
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
      // JavaScript indexes UTF-16 code units. A hard split after a high
      // surrogate would leave half the code point in each provider request.
      if (
        splitAt < remaining.length
        && splitAt > 0
        && remaining.charCodeAt(splitAt - 1) >= 0xd800
        && remaining.charCodeAt(splitAt - 1) <= 0xdbff
        && remaining.charCodeAt(splitAt) >= 0xdc00
        && remaining.charCodeAt(splitAt) <= 0xdfff
      ) {
        splitAt -= 1
      }
    }

    if (splitAt <= 0) {
      throw new Error('TTS chunking could not make forward progress')
    }

    chunks.push(remaining.slice(0, splitAt).trim())
    remaining = remaining.slice(splitAt).trim()
  }

  return chunks
}
