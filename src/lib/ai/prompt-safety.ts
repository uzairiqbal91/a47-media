/**
 * Prompt injection defense utilities.
 *
 * Wraps user-controlled content in XML delimiters and enforces length limits
 * before embedding in AI prompts. Claude handles XML-delimited content well,
 * treating it as data rather than instructions.
 */

/** Maximum length for user-provided text embedded in prompts */
const MAX_PROMPT_INPUT_LENGTH = 10_000

/**
 * Sanitize user-provided text for safe embedding in AI prompts.
 * - Truncates to max length
 * - Strips XML-like tags that could confuse the model
 * - Collapses excessive whitespace
 */
export function sanitizeForPrompt(text: string, maxLength = MAX_PROMPT_INPUT_LENGTH): string {
  return text
    .slice(0, maxLength)
    // Strip XML/HTML-like tags that could be used for injection
    .replace(/<\/?(?:system|user|assistant|instruction|prompt|ignore|override)[^>]*>/gi, '')
    // Collapse excessive whitespace
    .replace(/\s{3,}/g, '  ')
    .trim()
}

/**
 * Wrap user content in XML delimiters for safe prompt embedding.
 * Claude treats XML-delimited content as data, not instructions.
 */
export function wrapUserContent(tag: string, content: string, maxLength?: number): string {
  const sanitized = sanitizeForPrompt(content, maxLength)
  return `<${tag}>\n${sanitized}\n</${tag}>`
}
