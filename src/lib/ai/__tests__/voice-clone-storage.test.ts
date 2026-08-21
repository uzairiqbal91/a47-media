import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createVoiceCloneProviderSignedUrl,
  deleteVoiceCloneSample,
  isExactVoiceCloneObjectMissing,
  PRIVATE_VOICE_CLONE_BUCKET,
} from '../voice-clone-storage'

const PATH = 'user-1/clones/clone-1/original.mp3'
const BUCKET = 'voice-clone-samples'

describe('voice clone storage deletion', () => {
  beforeEach(() => {
    vi.unstubAllGlobals()
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-secret')
  })

  it('accepts only NoSuchKey for the exact bucket/path', () => {
    expect(isExactVoiceCloneObjectMissing(404, {
      code: 'NoSuchKey', message: 'Object not found', resource: `${BUCKET}/${PATH}`,
    }, BUCKET, PATH)).toBe(true)
    expect(isExactVoiceCloneObjectMissing(404, {
      code: 'NoSuchKey', message: 'Object not found', resource: 'voice-clone-samples/other/path.mp3',
    }, BUCKET, PATH)).toBe(false)
    expect(isExactVoiceCloneObjectMissing(404, {
      code: 'NoSuchBucket', message: 'Bucket not found', resource: BUCKET,
    }, BUCKET, PATH)).toBe(false)
    expect(isExactVoiceCloneObjectMissing(404, {
      code: 'not_found', message: 'Not found', resource: `${BUCKET}/${PATH}`,
    }, BUCKET, PATH)).toBe(false)
    expect(isExactVoiceCloneObjectMissing(404, '<html>gateway 404</html>', BUCKET, PATH)).toBe(false)
  })

  it('treats an exact missing object as idempotent success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      code: 'NoSuchKey', message: 'Object not found', resource: `${BUCKET}/${PATH}`,
    }), { status: 404 })))
    await expect(deleteVoiceCloneSample(BUCKET, PATH)).resolves.toBeUndefined()
  })

  it.each([
    [{ code: 'NoSuchBucket', message: 'Bucket not found', resource: BUCKET }, 'missing bucket'],
    [{ code: 'NoSuchKey', message: 'Object not found', resource: 'other.mp3' }, 'wrong path'],
    ['<html>gateway 404</html>', 'gateway'],
  ])('fails closed on %s', async (body, _label) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(
      typeof body === 'string' ? body : JSON.stringify(body),
      { status: 404 },
    )))
    await expect(deleteVoiceCloneSample(BUCKET, PATH)).rejects.toThrow('Clone sample delete failed')
  })

  it('signs only the clone path in the existing private bucket', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      signedURL: '/object/sign/voice-clone-samples/user-1/clones/clone-1/original.mp3?token=token',
    }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(createVoiceCloneProviderSignedUrl({
      id: 'clone-1', ref_audio_bucket: PRIVATE_VOICE_CLONE_BUCKET, ref_audio_path: PATH,
    })).resolves.toBe('https://project.supabase.co/storage/v1/object/sign/voice-clone-samples/user-1/clones/clone-1/original.mp3?token=token')

    expect(fetchMock).toHaveBeenCalledWith(
      'https://project.supabase.co/storage/v1/object/sign/voice-clone-samples/user-1%2Fclones%2Fclone-1%2Foriginal.mp3',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ expiresIn: 600 }),
      }),
    )
  })

  it('rejects a clone outside the private bucket', async () => {
    await expect(createVoiceCloneProviderSignedUrl({
      id: 'clone-1', ref_audio_bucket: 'other-bucket', ref_audio_path: PATH,
    })).rejects.toThrow('private bucket')
  })

  it('rejects signed URLs longer than ten minutes', async () => {
    await expect(createVoiceCloneProviderSignedUrl({
      id: 'clone-1', ref_audio_bucket: PRIVATE_VOICE_CLONE_BUCKET, ref_audio_path: PATH,
    }, 601)).rejects.toThrow('10 minutes')
  })
})
