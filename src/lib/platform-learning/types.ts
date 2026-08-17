export interface PlatformLearningSignalInput {
  signalType: string
  failureSignature: string
  format?: string | null
  reasonCodes?: readonly string[]
  abstractedNote?: string | null
  sourceWorkspaceId?: string | null
  contentOutputId?: string | null
}

export interface SanitizedPlatformLearningSignal {
  signal_type: string
  failure_signature: string
  content_format: string | null
  reason_codes: string[]
  abstracted_note: string | null
  source_workspace_id: string | null
  content_output_id: string | null
}

export type PlatformLearningWriteResult =
  | { status: 'recorded'; id: string }
  | { status: 'duplicate' }
  | { status: 'disabled' }
  | { status: 'rejected'; reason: string }

export class PlatformLearningSignalValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PlatformLearningSignalValidationError'
  }
}
