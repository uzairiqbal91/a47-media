import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { CANVA_EXPORT_BUCKET } from '@/lib/content/canva-export-storage'

export const maxDuration = 120

const DAY_MS = 24 * 60 * 60 * 1000
const PAGE_SIZE = 1000
const DEFAULT_TTL_DAYS = 7
const DEFAULT_MAX_DELETES = 5000
const DEFAULT_MAX_SCANNED = 20000

type StorageEntry = { name?: string; created_at?: string | null; updated_at?: string | null }
type ScanBudget = { entries: number; objects: number }
type ExportBucketClient = {
  list: (
    prefix: string,
    options: { limit: number; offset: number },
  ) => Promise<{ data: StorageEntry[] | null; error: { message: string } | null }>
  remove: (paths: string[]) => Promise<{ error: { message: string } | null }>
}

function envInt(name: string, fallback: number): number {
  const n = parseInt(process.env[name] || '', 10)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function isFolder(entry: StorageEntry): boolean {
  return Boolean(entry.name) && !entry.name!.includes('.')
}

async function listExpiredObjects(
  bucket: ExportBucketClient,
  prefix: string,
  cutoff: number,
  maxDeletes: number,
  maxScanned: number,
  out: string[],
  budget: ScanBudget,
): Promise<void> {
  let offset = 0
  while (out.length < maxDeletes && budget.entries < maxScanned) {
    const { data, error } = await bucket.list(prefix, { limit: PAGE_SIZE, offset })
    if (error) throw new Error(error.message)
    if (!data || data.length === 0) break

    for (const entry of data as StorageEntry[]) {
      if (!entry.name) continue
      budget.entries += 1
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      if (isFolder(entry)) {
        await listExpiredObjects(bucket, path, cutoff, maxDeletes, maxScanned, out, budget)
      } else {
        budget.objects += 1
        const timestamp = entry.created_at ?? entry.updated_at
        const created = timestamp ? new Date(timestamp).getTime() : 0
        if (created > 0 && created < cutoff) out.push(path)
      }
      if (out.length >= maxDeletes || budget.entries >= maxScanned) break
    }
    if (data.length < PAGE_SIZE) break
    offset += PAGE_SIZE
  }
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const ttlDays = envInt('CONTENT_EXPORTS_TTL_DAYS', DEFAULT_TTL_DAYS)
  const maxDeletes = envInt('CONTENT_EXPORTS_CLEANUP_MAX', DEFAULT_MAX_DELETES)
  const maxScanned = envInt('CONTENT_EXPORTS_CLEANUP_SCAN_MAX', DEFAULT_MAX_SCANNED)
  const cutoff = Date.now() - ttlDays * DAY_MS
  const serviceClient = await createServiceClient()
  const bucket = serviceClient.storage.from(CANVA_EXPORT_BUCKET)
  const toDelete: string[] = []

  const budget: ScanBudget = { entries: 0, objects: 0 }
  try {
    await listExpiredObjects(bucket, '', cutoff, maxDeletes, maxScanned, toDelete, budget)
  } catch (error) {
    console.error('[content-exports-cleanup] list failed', {
      message: error instanceof Error ? error.message : 'unknown',
    })
    return NextResponse.json({ error: 'Content export cleanup failed' }, { status: 500 })
  }

  let deleted = 0
  for (let i = 0; i < toDelete.length; i += 100) {
    const chunk = toDelete.slice(i, i + 100)
    const { error } = await bucket.remove(chunk)
    if (error) {
      console.error('[content-exports-cleanup] remove chunk failed', { message: error.message })
      continue
    }
    deleted += chunk.length
  }

  console.log('[content-exports-cleanup] completed', {
    scanned: budget.objects,
    inspectedEntries: budget.entries,
    deleted,
    ttlDays,
  })
  return NextResponse.json({
    scanned: budget.objects,
    inspectedEntries: budget.entries,
    deleted,
    ttlDays,
  })
}
