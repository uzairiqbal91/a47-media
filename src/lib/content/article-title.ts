function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export function generatedContentTitle(content: unknown): string | null {
  if (!content || typeof content !== 'object' || Array.isArray(content)) return null

  const root = content as Record<string, unknown>
  const nested = root.content && typeof root.content === 'object' && !Array.isArray(root.content)
    ? root.content as Record<string, unknown>
    : null

  return [root.title, nested?.title]
    .map(nonEmptyString)
    .find((title): title is string => title !== null) ?? null
}

export function protectedTopicFromRunMetadata(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const generationContext = (metadata as Record<string, unknown>).generation_context
  if (!generationContext || typeof generationContext !== 'object' || Array.isArray(generationContext)) {
    return null
  }
  return nonEmptyString((generationContext as Record<string, unknown>).protectedTopic)
}

export function resolveArticleTextTitle(input: {
  modality: string | null
  generatedTitle?: unknown
  protectedTopic?: unknown
  sourceTitle?: string | null
}): string {
  const generatedTitle = nonEmptyString(input.generatedTitle)
  const protectedTopic = nonEmptyString(input.protectedTopic)
  const sourceTitle = nonEmptyString(input.sourceTitle)

  if (input.modality?.trim().toLowerCase() === 'text') {
    return generatedTitle ?? protectedTopic ?? sourceTitle ?? 'Untitled'
  }

  return sourceTitle ?? generatedTitle ?? 'Untitled'
}
