/** What a Library video tile is allowed to request. Off-screen tiles get no file address. */
export function libraryVideoTileLoad(
  mediaUrl: string | null,
  visible: boolean,
): { src?: string; preload: 'none' | 'metadata' } {
  if (!mediaUrl || !visible) return { preload: 'none' }
  return { src: mediaUrl, preload: 'metadata' }
}

/** Still frame from a tile, used so the file address can be dropped after the first picture. */
export function libraryVideoFramePoster(video: HTMLVideoElement): string | null {
  const width = video.videoWidth
  const height = video.videoHeight
  if (!width || !height) return null
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) return null
  try {
    context.drawImage(video, 0, 0)
    return canvas.toDataURL('image/jpeg', 0.72)
  } catch {
    return null
  }
}
