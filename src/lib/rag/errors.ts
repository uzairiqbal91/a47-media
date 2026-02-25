export type ExtractionErrorCode =
  | 'NO_CAPTIONS'
  | 'PRIVATE_VIDEO'
  | 'NOT_FOUND'
  | 'BLOCKED_PLATFORM'
  | 'FETCH_FAILED'

export class ExtractionError extends Error {
  constructor(
    message: string,
    public readonly code: ExtractionErrorCode,
    public readonly userMessage: string
  ) {
    super(message)
    this.name = 'ExtractionError'
  }
}
