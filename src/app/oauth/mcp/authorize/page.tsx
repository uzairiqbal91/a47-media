import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { Button } from '@/components/ui/button'
import { AdSignupClaim } from '@/components/analytics/AdSignupClaim'
import { MCP_OAUTH_AUTHORIZE_PATH, MCP_OAUTH_CONSENT_PATH } from '@/lib/mcp/oauth/constants'
import { consentCreateDefault, MCP_CONSENT_CREATE_LABEL } from '@/lib/mcp/oauth/scopes'
import { pageSearchParams, parseAuthorizeRequest } from '@/lib/mcp/oauth/authorize'
import { signConsent } from '@/lib/mcp/oauth/crypto'
import { mcpIssuer } from '@/lib/mcp/oauth/metadata'
import { approvalAppNames, labelInSentence } from '@/lib/mcp/oauth/redirect'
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
  const params = pageSearchParams(await searchParams)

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
  const createDefault = consentCreateDefault(parsed.value.scopes)
  // ENG-1986: name the app by where it sends people back, never by the name it gave itself.
  const app = approvalAppNames(parsed.value.redirectUri, parsed.value.client.clientName)

  return (
    <main className="theme-creator theme-a47 flex min-h-screen items-center justify-center bg-card px-6">
      {/* ENG-2212: someone who signs up while connecting A47 inside ChatGPT may never open the dashboard. */}
      <AdSignupClaim />
      <div className="w-full max-w-[400px] space-y-6">
        <div className="space-y-2">
          <h1 className="type-heading-lg text-foreground">
            Allow {labelInSentence(app.label)} to use your A47 media?
          </h1>
          {app.claimedName && (
            <p className="type-body-sm text-muted-foreground">
              It calls itself “{app.claimedName}”. A47 hasn’t checked that name.
            </p>
          )}
          <p className="type-body-md text-muted-foreground">
            This connection can list your files. Create starts an image, video, or sound scene and uses usage.
          </p>
        </div>
        <form action={MCP_OAUTH_CONSENT_PATH} method="post" className="flex flex-col gap-3">
          <input type="hidden" name="payload" value={payload} />
          <label className="flex items-start gap-3 rounded-control border border-input bg-card px-3 py-3 type-body-md text-foreground">
            <input
              type="checkbox"
              name="create_media"
              value="yes"
              defaultChecked={createDefault}
              className="mt-1"
            />
            <span>{MCP_CONSENT_CREATE_LABEL}</span>
          </label>
          <Button type="submit" name="decision" value="allow" kind="primary" className="w-full">
            Allow
          </Button>
          <Button type="submit" name="decision" value="deny" kind="secondary" className="w-full">
            Cancel
          </Button>
        </form>
      </div>
    </main>
  )
}
