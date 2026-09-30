'use client'

import { useEffect, useRef, useState } from 'react'
import { libraryVideoFramePoster, libraryVideoTileLoad } from './library-video-tile'

/**
 * On-screen tiles may read a file only until the first frame is painted.
 * Chrome's metadata preload keeps an open-ended range going, so the address
 * is removed as soon as that frame exists.
 */
export function useLibraryVideoTile(mediaUrl: string | null) {
  const ref = useRef<HTMLVideoElement>(null)
  const releasedRef = useRef(false)
  const [visible, setVisible] = useState(false)
  const [released, setReleased] = useState(false)
  const [frame, setFrame] = useState<string | null>(null)

  useEffect(() => {
    releasedRef.current = false
    setVisible(false)
    setReleased(false)
    setFrame(null)
  }, [mediaUrl])

  useEffect(() => {
    const element = ref.current
    if (!mediaUrl || !element || released) return
    const observer = new IntersectionObserver(([entry]) => {
      setVisible(Boolean(entry?.isIntersecting))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [mediaUrl, released])

  useEffect(() => {
    const element = ref.current
    if (!element || !visible || released || !mediaUrl) return
    let frameCallback = 0
    const release = () => {
      if (releasedRef.current) return
      const poster = libraryVideoFramePoster(element)
      if (!poster) return
      releasedRef.current = true
      element.removeAttribute('src')
      element.load()
      setFrame(poster)
      setReleased(true)
    }
    if (typeof element.requestVideoFrameCallback === 'function') {
      frameCallback = element.requestVideoFrameCallback(() => release())
      const timer = window.setTimeout(() => release(), 1200)
      return () => {
        window.clearTimeout(timer)
        element.cancelVideoFrameCallback(frameCallback)
      }
    }
    const onData = () => release()
    if (element.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) onData()
    else element.addEventListener('loadeddata', onData)
    return () => element.removeEventListener('loadeddata', onData)
  }, [visible, released, mediaUrl])

  const tile = libraryVideoTileLoad(released ? null : mediaUrl, visible)
  return { ref, src: tile.src, preload: tile.preload, frame, releasedRef }
}
