export interface GoogleFontsFile {
  name: string
  path: string
  download_url: string | null
  type: 'file' | 'dir'
}

const STATIC_FACE_PRIORITIES = [
  /Regular\.ttf$/i,
  /Medium\.ttf$/i,
  /SemiBold\.ttf$/i,
  /(?<!Semi)Bold\.ttf$/i,
  /ExtraBold\.ttf$/i,
  /Black\.ttf$/i,
  /Italic\.ttf$/i,
]

export function selectGoogleFontFiles(
  rootFiles: GoogleFontsFile[],
  staticFiles: GoogleFontsFile[] = [],
): GoogleFontsFile[] {
  const rootFonts = rootFiles.filter((file) => file.type === 'file' && file.download_url && /\.ttf$/i.test(file.name))
  const staticFonts = staticFiles.filter((file) => file.type === 'file' && file.download_url && /\.ttf$/i.test(file.name))
  const candidates = staticFonts.length > 0 ? staticFonts : rootFonts
  const preferred = STATIC_FACE_PRIORITIES
    .map((pattern) => candidates.find((file) => pattern.test(file.name)))
    .filter((file): file is GoogleFontsFile => Boolean(file))
  const selected = preferred.length > 0 ? preferred : candidates
  return Array.from(new Map(selected.map((file) => [file.path, file])).values()).slice(0, 7)
}
