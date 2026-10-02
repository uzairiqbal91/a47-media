import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { MEDIA_WRITE_SCOPE } from '@/lib/api/v1/api-key-auth'
import { MCP_OAUTH_AUTHORIZE_PATH, MCP_OAUTH_CONSENT_PATH } from '@/lib/mcp/oauth/constants'
import { parseAuthorizeRequest } from '@/lib/mcp/oauth/authorize'
import { signConsent } from '@/lib/mcp/oauth/crypto'
import { mcpIssuer } from '@/lib/mcp/oauth/metadata'
import { originFromHeaderList } from '@/lib/net/request-origin'

export const dynamic = 'force-dynamic'

function ErrorBox({ title, detail }: { title: string; detail: string }) {
  return (
    <main className="theme-creator theme-a47 flex min-h-screen items-center justify-center bg-card px-6">
      <div className="w-full max-w-[400px] space-y-3">
        <h1 className="type-heading-lg text-foreground">{title}</h1>
        <p className="type-body-md text-muted-foreground">{detail}</p>
      </div>
    </main>
  )
}

export default async function McpAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const raw = await searchParams
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') params.set(key, value)
  }

  const origin = originFromHeaderList(await headers())
  const parsed = await parseAuthorizeRequest(params, origin)
  if (!parsed.ok) {
    if (parsed.error.redirectUri) {
      const url = new URL(parsed.error.redirectUri)
      url.searchParams.set('error', parsed.error.error)
      url.searchParams.set('error_description', parsed.error.errorDescription)
      if (parsed.error.state) url.searchParams.set('state', parsed.error.state)
      url.searchParams.set('iss', mcpIssuer(origin))
      redirect(url.toString())
    }
    return <ErrorBox title="Could not connect" detail={parsed.error.errorDescription} />
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    const next = `${MCP_OAUTH_AUTHORIZE_PATH}?${params.toString()}`
    redirect(`/auth/login?next=${encodeURIComponent(next)}`)
  }

  const payload = signConsent({
    clientId: parsed.value.client.clientId,
    clientName: parsed.value.client.clientName,
    redirectUri: parsed.value.redirectUri,
    codeChallenge: parsed.value.codeChallenge,
    state: parsed.value.state,
    resource: parsed.value.resource,
    scopes: parsed.value.scopes,
  })
  const canSpend = parsed.value.scopes.includes(MEDIA_WRITE_SCOPE)

  return (
    <main className="theme-creator theme-a47 flex min-h-screen items-center justify-center bg-card px-6">
      <div className="w-full max-w-[400px] space-y-6">
        <div className="space-y-2">
          <h1 className="type-heading-lg text-foreground">
            Allow {parsed.value.client.clientName} to use your A47 media?
          </h1>
          <p className="type-body-md text-muted-foreground">
            {canSpend
              ? 'This lets it list your files and start an image, video, or sound scene. Starting a file spends credits on your account.'
              : 'This lets it list your files. It cannot start a file or spend credits.'}
          </p>
        </div>
        <form action={MCP_OAUTH_CONSENT_PATH} method="post" className="flex flex-col gap-3">
          <input type="hidden" name="payload" value={payload} />
          <button
            type="submit"
            name="decision"
            value="allow"
            className="a47-press inline-flex h-11 w-full items-center justify-center rounded-control bg-primary type-label-md text-primary-foreground"
          >
            Allow
          </button>
          <button
            type="submit"
            name="decision"
            value="deny"
            className="a47-press inline-flex h-11 w-full items-center justify-center rounded-control border border-input bg-card type-label-md text-foreground"
          >
            Cancel
          </button>
        </form>
      </div>
    </main>
  )
}
