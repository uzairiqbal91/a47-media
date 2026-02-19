'use client'

import { useState, useRef, useEffect } from 'react'
import type { AudioFileSegment } from '@/types/database'

interface AudioPlayerProps {
  segments: AudioFileSegment[]
  voiceId: string
}

/**
 * Multi-segment sequential audio player.
 * Plays WAV segments in order with auto-advance.
 */
export function AudioPlayer({ segments, voiceId }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [currentIndex, setCurrentIndex] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)

  const currentSegment = segments[currentIndex]

  // Update audio source when segment changes
  useEffect(() => {
    if (audioRef.current && currentSegment) {
      audioRef.current.src = currentSegment.file_url
      audioRef.current.load()
      if (isPlaying) {
        audioRef.current.play().catch(() => setIsPlaying(false))
      }
    }
  }, [currentIndex])

  const handlePlay = () => {
    if (audioRef.current) {
      audioRef.current.play().catch(() => {})
      setIsPlaying(true)
    }
  }

  const handlePause = () => {
    if (audioRef.current) {
      audioRef.current.pause()
      setIsPlaying(false)
    }
  }

  const handleEnded = () => {
    // Auto-advance to next segment
    if (currentIndex < segments.length - 1) {
      setCurrentIndex(currentIndex + 1)
      // isPlaying stays true, useEffect will auto-play
    } else {
      setIsPlaying(false)
    }
  }

  const handleTimeUpdate = () => {
    if (audioRef.current) {
      setCurrentTime(audioRef.current.currentTime)
    }
  }

  const handleLoadedMetadata = () => {
    if (audioRef.current) {
      setDuration(audioRef.current.duration)
    }
  }

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const time = parseFloat(e.target.value)
    if (audioRef.current) {
      audioRef.current.currentTime = time
      setCurrentTime(time)
    }
  }

  const jumpToSegment = (index: number) => {
    setCurrentIndex(index)
    setCurrentTime(0)
    setDuration(0)
  }

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60)
    const s = Math.floor(seconds % 60)
    return `${m}:${s.toString().padStart(2, '0')}`
  }

  const handleDownload = (segment: AudioFileSegment) => {
    const link = document.createElement('a')
    link.href = segment.file_url
    link.download = `${segment.segment_name.toLowerCase().replace(/\s+/g, '-')}.wav`
    link.target = '_blank'
    link.click()
  }

  return (
    <div className="bg-neutral-900 rounded-xl overflow-hidden">
      {/* Hidden audio element */}
      <audio
        ref={audioRef}
        onEnded={handleEnded}
        onTimeUpdate={handleTimeUpdate}
        onLoadedMetadata={handleLoadedMetadata}
      />

      {/* Player controls */}
      <div className="px-5 pt-4 pb-3">
        <div className="flex items-center gap-4">
          {/* Play/Pause */}
          <button
            onClick={isPlaying ? handlePause : handlePlay}
            className="w-10 h-10 rounded-full bg-white flex items-center justify-center hover:bg-neutral-100 transition-colors flex-shrink-0"
          >
            {isPlaying ? (
              <svg className="w-5 h-5 text-neutral-900" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zM7 8a1 1 0 012 0v4a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v4a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" />
              </svg>
            ) : (
              <svg className="w-5 h-5 text-neutral-900 ml-0.5" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM9.555 7.168A1 1 0 008 8v4a1 1 0 001.555.832l3-2a1 1 0 000-1.664l-3-2z" clipRule="evenodd" />
              </svg>
            )}
          </button>

          {/* Progress */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs text-neutral-400 font-mono">{formatTime(currentTime)}</span>
              <input
                type="range"
                min={0}
                max={duration || 0}
                step={0.1}
                value={currentTime}
                onChange={handleSeek}
                className="flex-1 h-1 bg-neutral-700 rounded-full appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white"
              />
              <span className="text-xs text-neutral-400 font-mono">{formatTime(duration)}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-neutral-300 font-semibold truncate">
                {currentSegment?.segment_name || 'No segment'}
              </span>
              <span className="text-xs text-neutral-500">
                {currentIndex + 1} of {segments.length}
              </span>
            </div>
          </div>
        </div>

        {/* Voice badge */}
        <div className="flex items-center gap-2 mt-2">
          <span className="text-[10px] text-neutral-500 px-2 py-0.5 bg-neutral-800 rounded-full">
            Voice: {voiceId}
          </span>
          <span className="text-[10px] text-neutral-600">
            qwen3-tts-instruct-flash
          </span>
        </div>
      </div>

      {/* Segment list */}
      <div className="border-t border-neutral-800">
        {segments.map((segment, idx) => (
          <div
            key={idx}
            className={`flex items-center gap-3 px-5 py-2.5 cursor-pointer transition-colors ${
              idx === currentIndex
                ? 'bg-neutral-800'
                : 'hover:bg-neutral-800/50'
            }`}
            onClick={() => jumpToSegment(idx)}
          >
            {/* Segment number / playing indicator */}
            <div className="w-6 text-center flex-shrink-0">
              {idx === currentIndex && isPlaying ? (
                <div className="flex items-center justify-center gap-0.5">
                  <span className="w-0.5 h-3 bg-green-400 rounded-full animate-pulse" />
                  <span className="w-0.5 h-2 bg-green-400 rounded-full animate-pulse" style={{ animationDelay: '0.15s' }} />
                  <span className="w-0.5 h-3.5 bg-green-400 rounded-full animate-pulse" style={{ animationDelay: '0.3s' }} />
                </div>
              ) : (
                <span className={`text-xs font-semibold ${idx === currentIndex ? 'text-white' : 'text-neutral-500'}`}>
                  {idx + 1}
                </span>
              )}
            </div>

            {/* Segment name */}
            <span className={`text-sm flex-1 truncate ${idx === currentIndex ? 'text-white font-semibold' : 'text-neutral-400'}`}>
              {segment.segment_name}
            </span>

            {/* Download button */}
            <button
              onClick={(e) => {
                e.stopPropagation()
                handleDownload(segment)
              }}
              className="text-neutral-600 hover:text-neutral-300 transition-colors p-1"
              title="Download WAV"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
