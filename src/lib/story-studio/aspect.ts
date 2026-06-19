// Tailwind aspect class for a project's orientation — used by preview boxes so
// they match the rendered ratio instead of always assuming 9:16. Renders are
// generated in this ratio, so the box + image shape agree (no letterbox/crop).
export function aspectBoxClass(ratio: string | null | undefined): string {
  switch (ratio) {
    case '16:9': return 'aspect-video'
    case '1:1': return 'aspect-square'
    default: return 'aspect-[9/16]'
  }
}
