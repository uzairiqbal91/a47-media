import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyVoiceCloneSampleManifest,
  buildVoiceCloneSampleManifest,
  deleteVoiceCloneSampleSources,
  restoreVoiceCloneSampleSources,
  migrateVoiceCloneSamples,
  parseVoiceCloneSampleMigrationFlags,
  validateVoiceCloneSampleManifest,
  type VoiceCloneSampleManifest,
} from '../migrate-voice-clone-samples'

type Row = { id: string; publisher_id?: string; ref_audio_path: string; ref_audio_bucket?: string }

function fakeClient(initialRows: Row[], initialObjects: Record<string, Blob>) {
  const rows = initialRows.map((row) => ({
    ...row,
    publisher_id: row.publisher_id ?? row.ref_audio_path.split('/')[0],
  }))
  const objects = new Map(Object.entries(initialObjects))
  const uploads: string[] = []
  const removals: string[] = []
  const cursors: Array<string | null> = []
  const updates: Array<{ id: string; path: string; bucket: string }> = []
  let afterFirstPage: (() => void) | null = null

  const from = vi.fn(() => ({
    select: vi.fn(() => {
      let cursor: string | null = null
      const filters: Record<string, string> = {}
      const query = {
        not: vi.fn(() => query),
        order: vi.fn(() => query),
        gt: vi.fn((_column: string, value: string) => {
          cursor = value
          return query
        }),
        eq: vi.fn((column: string, value: string) => {
          filters[column] = value
          return query
        }),
        maybeSingle: vi.fn(async () => {
          const row = rows.find((candidate) => Object.entries(filters)
            .every(([column, value]) => candidate[column as keyof typeof candidate] === value))
          return { data: row ?? null, error: null }
        }),
        limit: vi.fn(async (limit: number) => {
          cursors.push(cursor)
          const page = rows
            .filter((row) => row.ref_audio_path && (cursor === null || row.id > cursor))
            .sort((a, b) => a.id.localeCompare(b.id))
            .slice(0, limit)
          if (cursors.length === 1) afterFirstPage?.()
          return { data: page.map(({ id, publisher_id, ref_audio_path, ref_audio_bucket }) => ({
            id, publisher_id, ref_audio_path, ref_audio_bucket,
          })), error: null }
        }),
      }
      return query
    }),
    update: vi.fn((patch: { ref_audio_bucket: string }) => {
      const filters: Record<string, string> = {}
      const chain = {
        eq: vi.fn((column: string, value: string) => {
          filters[column] = value
          if (filters.id && filters.ref_audio_path) {
            const row = rows.find((candidate) => candidate.id === filters.id
              && candidate.ref_audio_path === filters.ref_audio_path)
            if (row) {
              row.ref_audio_bucket = patch.ref_audio_bucket
              updates.push({ id: row.id, path: row.ref_audio_path, bucket: patch.ref_audio_bucket })
            }
          }
          return chain
        }),
        then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
      }
      return chain
    }),
  }))

  const storageFrom = vi.fn((bucket: string) => ({
    download: vi.fn(async (path: string) => {
      const blob = objects.get(`${bucket}/${path}`)
      return blob
        ? { data: blob, error: null }
        : { data: null, error: { statusCode: 404, code: 'NoSuchKey', message: 'Object not found' } }
    }),
    upload: vi.fn(async (path: string, bytes: Uint8Array, options: { contentType: string; upsert: boolean }) => {
      const key = `${bucket}/${path}`
      if (!options.upsert && objects.has(key)) return { error: { statusCode: 409, message: 'Already exists' } }
      const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
      objects.set(key, new Blob([copy], { type: options.contentType }))
      uploads.push(key)
      return { error: null }
    }),
    remove: vi.fn(async (paths: string[]) => {
      for (const path of paths) {
        objects.delete(`${bucket}/${path}`)
        removals.push(`${bucket}/${path}`)
      }
      return { error: null }
    }),
  }))

  return {
    client: { from, storage: { from: storageFrom } } as never,
    rows,
    objects,
    uploads,
    removals,
    cursors,
    updates,
    setAfterFirstPage(callback: () => void) { afterFirstPage = callback },
  }
}

function memoryStore() {
  let value: string | null = null
  return {
    read: vi.fn(async () => {
      if (value === null) throw new Error('manifest does not exist')
      return value
    }),
    writeImmutable: vi.fn(async (_path: string, next: string) => {
      if (value !== null) throw new Error('manifest already exists')
      value = next
    }),
    get value() { return value },
  }
}

const PATH = 'publisher/clones/clone-1/original.wav'

describe('voice clone sample immutable migration manifest', () => {
  beforeEach(() => vi.clearAllMocks())

  it('requires a manifest path and keeps apply and delete-source as separate phases', () => {
    expect(() => parseVoiceCloneSampleMigrationFlags(['--apply'])).toThrow('--manifest')
    expect(() => parseVoiceCloneSampleMigrationFlags(['--manifest', 'manifest.json', '--apply', '--delete-source']))
      .toThrow('separate phases')
    expect(parseVoiceCloneSampleMigrationFlags(['--manifest', 'manifest.json', '--delete-source'])).toEqual({
      mode: 'delete-source',
      manifestPath: 'manifest.json',
    })
    expect(parseVoiceCloneSampleMigrationFlags(['--manifest', 'manifest.json', '--restore-source'])).toEqual({
      mode: 'restore-source',
      manifestPath: 'manifest.json',
    })
    expect(() => parseVoiceCloneSampleMigrationFlags([
      '--manifest', 'manifest.json', '--delete-source', '--restore-source',
    ])).toThrow(/separate phases/i)
  })

  it('writes and prints stable IDs, storage coordinates, size, and SHA-256 in dry-run mode', async () => {
    const fixture = fakeClient(
      [{ id: 'clone-1', ref_audio_path: PATH }],
      { [`voice-samples/${PATH}`]: new Blob(['sample'], { type: 'audio/wav' }) },
    )
    const store = memoryStore()
    const log = vi.fn()

    const result = await migrateVoiceCloneSamples(
      fixture.client,
      { mode: 'prepare', manifestPath: 'manifest.json' },
      log,
      store,
    )

    expect(result).toMatchObject({ considered: 1, copied: 0, deleted: 0 })
    const manifest = JSON.parse(store.value!) as VoiceCloneSampleManifest
    expect(manifest.manifestId).toMatch(/^[a-f0-9]{64}$/)
    expect(manifest.entries[0]).toMatchObject({
      cloneId: 'clone-1',
      ownerId: 'publisher',
      source: { bucket: 'voice-samples', path: PATH },
      destination: { bucket: 'voice-clone-samples', path: PATH },
      bytes: 6,
      contentType: 'audio/wav',
    })
    expect(manifest.entries[0].entryId).toMatch(/^[a-f0-9]{64}$/)
    expect(manifest.entries[0].sha256).toMatch(/^[a-f0-9]{64}$/)
    expect(log).toHaveBeenCalledWith(expect.stringContaining(manifest.manifestId))
  })

  it('uses keyset pagination so deletions before the cursor cannot skip later rows', async () => {
    const rows = Array.from({ length: 1000 }, (_, index) => ({
      id: `clone-${String(index).padStart(4, '0')}`,
      ref_audio_path: `publisher/clones/clone-${String(index).padStart(4, '0')}/original.wav`,
    }))
    const objects = Object.fromEntries(rows.map((row) => [
      `voice-samples/${row.ref_audio_path}`,
      new Blob([row.id], { type: 'audio/wav' }),
    ]))
    const fixture = fakeClient(rows, objects)
    fixture.setAfterFirstPage(() => {
      fixture.rows.splice(0, 500)
      const added = {
        id: 'clone-1000',
        publisher_id: 'publisher',
        ref_audio_path: 'publisher/clones/clone-1000/original.wav',
      }
      fixture.rows.push(added)
      fixture.objects.set(`voice-samples/${added.ref_audio_path}`, new Blob([added.id], { type: 'audio/wav' }))
    })

    const manifest = await buildVoiceCloneSampleManifest(fixture.client)

    expect(manifest.entries).toHaveLength(1001)
    expect(manifest.entries.at(-1)?.cloneId).toBe('clone-1000')
    expect(fixture.cursors).toEqual([null, 'clone-0999'])
  })

  it('apply consumes only the immutable manifest even when the database dataset changes', async () => {
    const fixture = fakeClient(
      [{ id: 'clone-1', ref_audio_path: PATH }],
      { [`voice-samples/${PATH}`]: new Blob(['sample'], { type: 'audio/wav' }) },
    )
    const manifest = await buildVoiceCloneSampleManifest(fixture.client)
    fixture.rows.push({
      id: 'clone-new',
      publisher_id: 'publisher',
      ref_audio_path: 'publisher/clones/clone-new/original.wav',
    })
    fixture.objects.set('voice-samples/publisher/clones/clone-new/original.wav', new Blob(['new'], { type: 'audio/wav' }))

    const result = await applyVoiceCloneSampleManifest(fixture.client, manifest)

    expect(result).toEqual({ considered: 1, copied: 1, verified: 1 })
    expect(fixture.uploads).toEqual([`voice-clone-samples/${PATH}`])
    expect(fixture.updates).toEqual([{ id: 'clone-1', path: PATH, bucket: 'voice-clone-samples' }])
  })

  it('delete-source fails closed when the database row disappears', async () => {
    const fixture = fakeClient(
      [{ id: 'clone-1', ref_audio_path: PATH }],
      { [`voice-samples/${PATH}`]: new Blob(['sample'], { type: 'audio/wav' }) },
    )
    const manifest = await buildVoiceCloneSampleManifest(fixture.client)
    await applyVoiceCloneSampleManifest(fixture.client, manifest)
    fixture.rows.splice(0)

    await expect(deleteVoiceCloneSampleSources(fixture.client, manifest)).rejects.toThrow(/row binding/i)
    expect(fixture.removals).toEqual([])
    expect(fixture.objects.has(`voice-clone-samples/${PATH}`)).toBe(true)
  })

  it('refuses source or destination checksum mismatches and never deletes', async () => {
    const fixture = fakeClient(
      [{ id: 'clone-1', ref_audio_path: PATH }],
      { [`voice-samples/${PATH}`]: new Blob(['sample'], { type: 'audio/wav' }) },
    )
    const manifest = await buildVoiceCloneSampleManifest(fixture.client)
    fixture.objects.set(`voice-samples/${PATH}`, new Blob(['changed'], { type: 'audio/wav' }))
    await expect(applyVoiceCloneSampleManifest(fixture.client, manifest)).rejects.toThrow(/source checksum mismatch/i)
    expect(fixture.uploads).toEqual([])

    fixture.objects.set(`voice-clone-samples/${PATH}`, new Blob(['wrong'], { type: 'audio/wav' }))
    fixture.rows[0].ref_audio_bucket = 'voice-clone-samples'
    await expect(deleteVoiceCloneSampleSources(fixture.client, manifest)).rejects.toThrow(/destination checksum mismatch/i)
    expect(fixture.removals).toEqual([])
  })

  it('resumes by verifying an existing matching destination without overwriting it', async () => {
    const source = new Blob(['sample'], { type: 'audio/wav' })
    const fixture = fakeClient(
      [{ id: 'clone-1', ref_audio_path: PATH }],
      {
        [`voice-samples/${PATH}`]: source,
        [`voice-clone-samples/${PATH}`]: source,
      },
    )
    const manifest = await buildVoiceCloneSampleManifest(fixture.client)

    const result = await applyVoiceCloneSampleManifest(fixture.client, manifest)

    expect(result).toEqual({ considered: 1, copied: 0, verified: 1 })
    expect(fixture.uploads).toEqual([])
    expect(fixture.updates).toHaveLength(1)
  })

  it('detects any manifest tampering before storage mutation', async () => {
    const fixture = fakeClient(
      [{ id: 'clone-1', ref_audio_path: PATH }],
      { [`voice-samples/${PATH}`]: new Blob(['sample'], { type: 'audio/wav' }) },
    )
    const manifest = await buildVoiceCloneSampleManifest(fixture.client)
    const tampered = structuredClone(manifest)
    tampered.entries[0].destination.path = 'other.wav'

    expect(() => validateVoiceCloneSampleManifest(tampered)).toThrow(/manifest integrity/i)
    await expect(applyVoiceCloneSampleManifest(fixture.client, tampered)).rejects.toThrow(/manifest integrity/i)
    expect(fixture.uploads).toEqual([])
  })

  it.each([
    ['cross-tenant', { id: 'clone-1', publisher_id: 'publisher', ref_audio_path: 'other/clones/clone-1/original.wav' }],
    ['stock path', { id: 'clone-1', publisher_id: 'publisher', ref_audio_path: 'stock/voice.wav' }],
    ['traversal', { id: 'clone-1', publisher_id: 'publisher', ref_audio_path: 'publisher/clones/../secret.wav' }],
    ['wrong clone coordinate', { id: 'clone-1', publisher_id: 'publisher', ref_audio_path: 'publisher/clones/clone-2/original.wav' }],
  ])('rejects %s coordinates before reading Storage', async (_label, unsafeRow) => {
    const fixture = fakeClient(
      [unsafeRow],
      { [`voice-samples/${unsafeRow.ref_audio_path}`]: new Blob(['sample'], { type: 'audio/wav' }) },
    )

    await expect(buildVoiceCloneSampleManifest(fixture.client)).rejects.toThrow(/legacy sample coordinate/i)
    expect(fixture.uploads).toEqual([])
  })

  it.each(['owner', 'path'])('fails apply and delete when the row %s changes after prepare', async (mutation) => {
    const fixture = fakeClient(
      [{ id: 'clone-1', publisher_id: 'publisher', ref_audio_path: PATH }],
      {
        [`voice-samples/${PATH}`]: new Blob(['sample'], { type: 'audio/wav' }),
        [`voice-clone-samples/${PATH}`]: new Blob(['sample'], { type: 'audio/wav' }),
      },
    )
    const manifest = await buildVoiceCloneSampleManifest(fixture.client)
    if (mutation === 'owner') fixture.rows[0].publisher_id = 'other'
    else fixture.rows[0].ref_audio_path = 'publisher/clones/clone-1/changed.wav'

    await expect(applyVoiceCloneSampleManifest(fixture.client, manifest)).rejects.toThrow(/row binding/i)
    await expect(deleteVoiceCloneSampleSources(fixture.client, manifest)).rejects.toThrow(/row binding/i)
    expect(fixture.removals).toEqual([])
  })

  it('covers the owner in the immutable checksum', async () => {
    const fixture = fakeClient(
      [{ id: 'clone-1', publisher_id: 'publisher', ref_audio_path: PATH }],
      { [`voice-samples/${PATH}`]: new Blob(['sample'], { type: 'audio/wav' }) },
    )
    const manifest = await buildVoiceCloneSampleManifest(fixture.client)
    const tampered = structuredClone(manifest)
    tampered.entries[0].ownerId = 'other'

    expect(() => validateVoiceCloneSampleManifest(tampered)).toThrow(/manifest integrity/i)
  })

  it('restores a deleted legacy source from the verified private destination without overwriting', async () => {
    const fixture = fakeClient(
      [{ id: 'clone-1', publisher_id: 'publisher', ref_audio_path: PATH, ref_audio_bucket: 'voice-clone-samples' }],
      { [`voice-clone-samples/${PATH}`]: new Blob(['sample'], { type: 'audio/wav' }) },
    )
    const sourceFixture = fakeClient(
      [{ id: 'clone-1', publisher_id: 'publisher', ref_audio_path: PATH }],
      { [`voice-samples/${PATH}`]: new Blob(['sample'], { type: 'audio/wav' }) },
    )
    const manifest = await buildVoiceCloneSampleManifest(sourceFixture.client)

    const restored = await restoreVoiceCloneSampleSources(fixture.client, manifest)
    const replay = await restoreVoiceCloneSampleSources(fixture.client, manifest)

    expect(restored).toEqual({ considered: 1, restored: 1, verified: 1 })
    expect(replay).toEqual({ considered: 1, restored: 0, verified: 1 })
    expect(fixture.objects.has(`voice-samples/${PATH}`)).toBe(true)
  })
})
