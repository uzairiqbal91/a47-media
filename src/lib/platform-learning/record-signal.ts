import { createServiceClient } from '@/lib/supabase/server'
import { sanitizePlatformLearningSignal } from './sanitize'
import {
  PlatformLearningSignalValidationError,
  type PlatformLearningSignalInput,
  type PlatformLearningWriteResult,
} from './types'

export const PLATFORM_LEARNING_STORE_ENABLED =
  process.env.PLATFORM_LEARNING_STORE_ENABLED !== 'false'

export async function recordPlatformLearningSignal(
  input: PlatformLearningSignalInput,
): Promise<PlatformLearningWriteResult> {
  if (!PLATFORM_LEARNING_STORE_ENABLED) return { status: 'disabled' }

  let signal
  try {
    signal = sanitizePlatformLearningSignal(input)
  } catch (error) {
    if (error instanceof PlatformLearningSignalValidationError) {
      return { status: 'rejected', reason: error.message }
    }
    throw error
  }

  const client = await createServiceClient()
  const { data, error } = await client
    .from('platform_learning_signals')
    .upsert(signal, { onConflict: 'failure_signature', ignoreDuplicates: true })
    .select('id')

  if (error) throw error

  const inserted = data?.[0]
  return inserted?.id ? { status: 'recorded', id: String(inserted.id) } : { status: 'duplicate' }
}
