import { NextRequest } from 'next/server'
import { handleV1WorkbenchPublish } from '@/lib/api/v1/publish-workbench'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

type Params = { params: Promise<{ id: string }> }

/** Workbench dry-run. Marks review status inside the app and posts nowhere. */
export async function POST(req: NextRequest, { params }: Params) {
  const { id } = await params
  return handleV1WorkbenchPublish(req, id)
}
