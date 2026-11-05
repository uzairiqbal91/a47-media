/**
 * ENG-1937 (staging e82aa0d1, 5 Nov: the title said "Kenn Ricci, Flexjet", our transcript of the video
 * labelled him "Ken Ricci" — how the name sounds — and the slide's headline was written "Ken Ricci").
 * A name the poster typed in their own title is the spelling: a transcript name one letter away from
 * it (a first OR a last name, the other the same) takes the title's spelling. Short words (under four
 * letters in the title's spelling) are never changed. PURE.
 */
export function alignNamesToTitle(text: string, title: string | null | undefined): string {
  if (!text || !title) return text
  const names = [...title.matchAll(/\b([A-Z][a-z'’-]+) ([A-Z][a-z'’-]+)\b/g)].map((m) => [m[1], m[2]] as const)
  if (names.length === 0) return text
  let out = text
  for (const [first, last] of names) {
    out = out.replace(/\b([A-Z][a-z'’-]+) ([A-Z][a-z'’-]+)\b/g, (whole, a: string, b: string) => {
      if (a === first && b === last) return whole
      if (b === last && a !== first && first.length >= 4 && oneEditApart(a, first)) return `${first} ${last}`
      if (a === first && b !== last && last.length >= 4 && oneEditApart(b, last)) return `${first} ${last}`
      return whole
    })
  }
  return out
}

/** True when `a` and `b` differ by exactly one inserted, deleted or changed letter. PURE. */
export function oneEditApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1)
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1)
}
