'use client'

import { useState, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Upload, Mic, MicOff, Play, Pause, X, Loader2, AlertCircle } from 'lucide-react'
import { GrowingTextarea } from '@/components/ui/growing-textarea'

interface VoiceUploaderProps {
  onSuccess: () => void
  onCancel: () => void
}

const MAX_AUDIO_SIZE_MB = 10
const ALLOWED_EXTENSIONS = '.wav,.mp3,.m4a,.webm'

export function VoiceUploader({ onSuccess, onCancel }: VoiceUploaderProps) {
  // Form state
  const [name, setName] = useState('')
  const [preferredName, setPreferredName] = useState('')
  const [refText, setRefText] = useState('')
  const [audioFile, setAudioFile] = useState<File | null>(null)

  // Recording state
  const [isRecording, setIsRecording] = useState(false)
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null)
  const [recordingDuration, setRecordingDuration] = useState(0)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const recordingTimerRef = useRef<NodeJS.Timeout | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const recordingMimeRef = useRef<string>('audio/webm')

  // Preview state
  const [isPlaying, setIsPlaying] = useState(false)
  const previewAudioRef = useRef<HTMLAudioElement | null>(null)

  // Submit state
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // File input ref
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return

    if (file.size > MAX_AUDIO_SIZE_MB * 1024 * 1024) {
      setError(`File must be under ${MAX_AUDIO_SIZE_MB}MB`)
      return
    }

    setAudioFile(file)
    setRecordedBlob(null)
    setError(null)

    // Auto-fill name from filename if empty
    if (!name) {
      const baseName = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ')
      setName(baseName)
    }
  }

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })

      // Pick best supported MIME type; fall back to browser default
      const preferredType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
        .find(type => MediaRecorder.isTypeSupported(type))

      const mediaRecorder = preferredType
        ? new MediaRecorder(stream, { mimeType: preferredType })
        : new MediaRecorder(stream)

      // Read the actual MIME type the browser is using (always set after construction)
      recordingMimeRef.current = mediaRecorder.mimeType || preferredType || 'audio/mp4'
      mediaRecorderRef.current = mediaRecorder
      chunksRef.current = []

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data)
      }

      mediaRecorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recordingMimeRef.current })
        setRecordedBlob(blob)
        setAudioFile(null)
        stream.getTracks().forEach(track => track.stop())
      }

      mediaRecorder.start()
      setIsRecording(true)
      setRecordingDuration(0)
      setError(null)

      // Update duration timer
      recordingTimerRef.current = setInterval(() => {
        setRecordingDuration(prev => prev + 1)
      }, 1000)
    } catch (err) {
      setError('Microphone access denied. Please allow microphone access in your browser settings.')
    }
  }

  const stopRecording = () => {
    mediaRecorderRef.current?.stop()
    setIsRecording(false)
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current)
      recordingTimerRef.current = null
    }
  }

  const playPreview = async () => {
    const source = recordedBlob || audioFile
    if (!source) return

    if (isPlaying) {
      previewAudioRef.current?.pause()
      setIsPlaying(false)
      return
    }

    const url = URL.createObjectURL(source)
    const audio = new Audio(url)
    previewAudioRef.current = audio

    audio.onended = () => {
      setIsPlaying(false)
      URL.revokeObjectURL(url)
    }

    audio.onerror = () => {
      setIsPlaying(false)
      URL.revokeObjectURL(url)
      setError('Cannot play this audio format in your browser. The recording will still be uploaded correctly.')
    }

    try {
      await audio.play()
      setIsPlaying(true)
    } catch {
      setIsPlaying(false)
      URL.revokeObjectURL(url)
      setError('Cannot play this audio format in your browser. The recording will still be uploaded correctly.')
    }
  }

  const clearAudio = () => {
    previewAudioRef.current?.pause()
    setIsPlaying(false)
    setAudioFile(null)
    setRecordedBlob(null)
    setRecordingDuration(0)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleSubmit = async () => {
    const recMime = recordingMimeRef.current
    const recExt = recMime.includes('mp4') ? 'mp4' : recMime.includes('ogg') ? 'ogg' : 'webm'
    const audioSource = audioFile || (recordedBlob ? new File([recordedBlob], `recording.${recExt}`, { type: recMime }) : null)
    if (!audioSource || !name.trim() || !preferredName.trim()) return

    // Validate preferred_name
    if (!/^[a-zA-Z0-9_]{1,16}$/.test(preferredName)) {
      setError('Voice ID must be 1-16 characters: letters, digits, and underscores only')
      return
    }

    setSubmitting(true)
    setError(null)

    try {
      const formData = new FormData()
      formData.append('audio', audioSource)
      formData.append('name', name.trim())
      formData.append('preferred_name', preferredName.trim())
      if (refText.trim()) formData.append('ref_text', refText.trim())

      const res = await fetch('/api/voices', {
        method: 'POST',
        body: formData,
      })

      const data = await res.json()

      if (!res.ok) {
        throw new Error(data.error || 'Failed to create voice')
      }

      onSuccess()
    } catch (err: any) {
      setError(err.message || 'Failed to create voice clone')
    } finally {
      setSubmitting(false)
    }
  }

  const hasAudio = !!audioFile || !!recordedBlob
  const canSubmit = hasAudio && name.trim() && preferredName.trim() && !submitting

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-display font-semibold text-foreground">Create Voice Clone</h3>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          <X className="w-4 h-4" />
        </Button>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-4">
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-destructive flex-shrink-0 mt-0.5" />
            <p className="text-sm text-destructive">{error}</p>
          </div>
        </div>
      )}

      {/* Audio Input */}
      <div className="space-y-3">
        <Label>Voice Sample</Label>
        <p className="text-xs text-muted-foreground">
          Upload an audio file or record directly. 10-60 seconds recommended, minimum 24kHz sample rate.
        </p>

        {!hasAudio && !isRecording && (
          <div className="flex gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="w-4 h-4 mr-2" />
              Upload File
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={startRecording}
            >
              <Mic className="w-4 h-4 mr-2" />
              Record
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept={ALLOWED_EXTENSIONS}
              onChange={handleFileSelect}
              className="hidden"
            />
          </div>
        )}

        {isRecording && (
          <div className="flex items-center gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4">
            <div className="w-3 h-3 rounded-full bg-destructive animate-pulse" />
            <span className="text-sm font-medium text-foreground">
              Recording... {recordingDuration}s
            </span>
            <Button variant="destructive" size="sm" onClick={stopRecording}>
              <MicOff className="w-4 h-4 mr-2" />
              Stop
            </Button>
          </div>
        )}

        {hasAudio && !isRecording && (
          <div className="flex items-center gap-3 rounded-lg border bg-card p-4">
            <Button variant="ghost" size="sm" onClick={playPreview}>
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </Button>
            <span className="text-sm text-foreground flex-1">
              {audioFile ? audioFile.name : `Recording (${recordingDuration}s)`}
            </span>
            <Button variant="ghost" size="sm" onClick={clearAudio}>
              <X className="w-4 h-4" />
            </Button>
          </div>
        )}
      </div>

      {/* Name */}
      <div className="space-y-2">
        <Label htmlFor="voice-name">Display Name</Label>
        <Input
          id="voice-name"
          value={name}
          onChange={e => setName(e.target.value)}
          placeholder="e.g. Sarah's Voice"
          maxLength={100}
        />
      </div>

      {/* Preferred Name (DashScope ID) */}
      <div className="space-y-2">
        <Label htmlFor="preferred-name">Voice ID</Label>
        <p className="text-xs text-muted-foreground">
          Used internally by DashScope. Max 16 characters: letters, digits, and underscores only.
        </p>
        <Input
          id="preferred-name"
          value={preferredName}
          onChange={e => setPreferredName(e.target.value.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 16))}
          placeholder="e.g. sarah_voice"
          maxLength={16}
        />
      </div>

      {/* Transcript (optional) */}
      <div className="space-y-2">
        <Label htmlFor="ref-text">Transcript (optional)</Label>
        <p className="text-xs text-muted-foreground">
          Providing a transcript of what's said in the audio sample improves clone quality.
        </p>
        <GrowingTextarea
          id="ref-text"
          value={refText}
          onChange={e => setRefText(e.target.value)}
          placeholder="Type what is spoken in the audio sample..."
          wrapperClassName="w-full"
          className="flex min-h-0 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          minRows={3}
          maxRows={12}
          expandLabel="Edit text"
        />
      </div>

      {/* Submit */}
      <div className="flex gap-3">
        <Button onClick={handleSubmit} disabled={!canSubmit}>
          {submitting ? (
            <>
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />
              Registering Voice...
            </>
          ) : (
            'Create Voice Clone'
          )}
        </Button>
        <Button variant="outline" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>
      </div>
    </div>
  )
}
