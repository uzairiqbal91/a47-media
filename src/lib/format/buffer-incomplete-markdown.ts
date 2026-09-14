/**
 * Hide unfinished markdown tokens at the streaming suffix so ReactMarkdown does
 * not flash raw `*`, `**`, `_`, or backticks. Completed markup is unchanged.
 */
export function bufferIncompleteMarkdown(text: string): string {
  if (!text) return text

  if (hasUnclosedFence(text)) return text

  if (/\[[^\]]*\]\([^)]*$/.test(text)) {
    return text.replace(/\[([^\]]+)\]\([^)]*$/, '$1')
  }
  if (/\[[^\]]*$/.test(text)) {
    return text.replace(/\[([^\]]*)$/, '$1')
  }

  if ((text.match(/`/g) ?? []).length % 2 === 1) {
    return text.replace(/`([^`]*)$/, '$1')
  }

  if (countToken(text, '**') % 2 === 1) {
    return text.replace(/\*\*([^*]*)$/, '$1')
  }
  if (countToken(text, '__') % 2 === 1) {
    return text.replace(/__([^_]*)$/, '$1')
  }

  if (hasUnclosedSingleMarker(text, '*') && !isListOpenerSuffix(text, '*')) {
    return text.replace(/(^|[^\\])\*([^*]*)$/, '$1$2')
  }
  if (hasUnclosedSingleMarker(text, '_') && !isListOpenerSuffix(text, '_')) {
    return text.replace(/(^|[^\\])_([^_]*)$/, '$1$2')
  }

  return text
}

function countToken(text: string, token: string): number {
  let count = 0
  let from = 0
  while (from < text.length) {
    const at = text.indexOf(token, from)
    if (at === -1) break
    count += 1
    from = at + token.length
  }
  return count
}

function hasUnclosedFence(text: string): boolean {
  return countToken(text, '```') % 2 === 1
}

function hasUnclosedSingleMarker(text: string, marker: '*' | '_'): boolean {
  const doubled = marker === '*' ? '**' : '__'
  const stripped = text.split(doubled).join('')
  let unpaired = 0
  for (const char of stripped) {
    if (char === marker) unpaired += 1
  }
  return unpaired % 2 === 1
}

function isListOpenerSuffix(text: string, marker: '*' | '_'): boolean {
  return new RegExp(`(?:^|\\n)${marker === '*' ? '\\*' : '_'}\\s?$`).test(text)
}
