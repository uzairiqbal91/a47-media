export function imageThumbnailPath(originalPath: string | null | undefined): string | null {
  if (!originalPath || originalPath.endsWith('.thumb.webp')) return null
  const parts = originalPath.split('/')
  if (parts.length < 2 || parts.some(part => !/^[\w.-]+$/.test(part) || part === '.' || part === '..')) return null
  return `${originalPath}.thumb.webp`
}
