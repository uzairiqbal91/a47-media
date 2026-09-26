import { NextResponse } from 'next/server'

function page(title: string, message: string) {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><p>${message}</p><p><a href="/dashboard/ai-videos">Back to AI Videos</a></p></body></html>`
  return new NextResponse(html, { headers: { 'content-type': 'text/html; charset=utf-8' } })
}

/** Real-person scan callbacks are not accepted. */
export async function GET() {
  return page('Real-person verification is closed', 'Add a virtual portrait from AI Videos. A face scan is not used.')
}
