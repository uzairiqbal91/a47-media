'use client'

/**
 * A47 New Direction · Settings › API & MCP (Fish, 30 Sep). New tab, not in Figma yet.
 * Goes to: src/components/settings/ApiKeysTab.tsx. NewDirectionSettings renders it for `?tab=api`.
 *
 * Built from the team's docs:
 *   ENG-369            mint / list / revoke in Settings. The raw key is shown once.
 *                      GET  /api/api-keys             → { keys }
 *                      POST /api/api-keys { name }    → { key, secret }
 *                      POST /api/api-keys/:id/revoke  → { key }
 *   ENG-745            /api/mcp with Authorization: Bearer. A Settings key has media:read and media:write,
 *                      so chat can look files up and start an image, video, or sound scene.
 *   ENG-936            Add to Cursor deeplink, Claude and Codex steps, and /llms.txt.
 *   ENG-2089           Grok Bot tab: custom connector, server URL, Bearer header. No install link.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Check, CircleAlert, Copy } from 'lucide-react'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { StudioApiKeyPublic } from '@/lib/api-keys/types'
import {
  KEY_ENV,
  MCP_PATH,
  claudeCodeCommand,
  claudeConnectorHref,
  codexAddCommand,
  codexToml,
  cursorInstallHref,
  cursorMcpJson,
  grokBotAuthorizationHeader,
  keyExportLine,
  mcpServerUrl,
} from '@/lib/mcp/connect'
import { a47SkillFile, MCP_PUBLIC_TOOLS, type McpHarness } from '@/lib/mcp/public-tools'
import { cn } from '@/lib/utils'
import { PlainButton } from '@/components/ui/plain-button'
import { ConnectedApps } from '@/components/settings/ConnectedApps'

export { KEY_ENV, MCP_PATH }

const NAME_MAX = 80

export type McpClient = McpHarness | 'grokbot'

const CLIENTS: ReadonlyArray<{ value: McpClient; label: string }> = [
  { value: 'claude', label: 'Claude' },
  { value: 'cursor', label: 'Cursor' },
  { value: 'codex', label: 'Codex' },
  { value: 'grokbot', label: 'Grok Bot' },
]

function downloadSkill(client: McpHarness) {
  const file = a47SkillFile(client)
  const url = URL.createObjectURL(new Blob([file.body], { type: 'text/markdown' }))
  const link = document.createElement('a')
  link.href = url
  link.download = file.filename
  link.click()
  URL.revokeObjectURL(url)
}

const formatDate = (value: string) => new Date(value).toLocaleDateString('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

/** Active keys first, newest first within each group. */
function sortKeys(keys: StudioApiKeyPublic[]) {
  return [...keys].sort((a, b) => {
    if (!a.revoked_at !== !b.revoked_at) return a.revoked_at ? 1 : -1
    return b.created_at.localeCompare(a.created_at)
  })
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = useCallback(async (id: string, text: string) => {
    clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(text)
      setFailed(null)
      setCopied(id)
      timer.current = setTimeout(() => setCopied(null), 2000)
    } catch {
      setCopied(null)
      setFailed(id)
    }
  }, [])

  return { copied, failed, copy }
}

function CopyButton({ id, text, label, copyState, className, idleLabel = 'Copy' }: {
  id: string
  text: string
  /** What is copied, for the accessible name: "Copy {label}". */
  label: string
  copyState: ReturnType<typeof useCopy>
  className?: string
  idleLabel?: string
}) {
  const copied = copyState.copied === id
  const failed = copyState.failed === id
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      onClick={() => void copyState.copy(id, text)}
      className={cn('a47-press h-8 shrink-0 rounded-control bg-card', className)}
    >
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      {copied ? 'Copied' : failed ? 'Select to copy' : idleLabel}
    </Button>
  )
}

/** Caption bar (where the code goes + Copy), then the code. The code scrolls sideways on its own. */
function CodeBlock({ id, code, caption, label, copyState, idleLabel }: {
  id: string
  code: string
  caption: string
  label: string
  copyState: ReturnType<typeof useCopy>
  idleLabel?: string
}) {
  return (
    <div className="overflow-hidden rounded-control border border-border bg-background">
      <div className="flex items-center justify-between gap-3 border-b border-border py-1.5 pl-4 pr-1.5">
        <span className="type-caption min-w-0 truncate font-mono text-muted-foreground">{caption}</span>
        <CopyButton id={id} text={code} label={label} copyState={copyState} idleLabel={idleLabel} />
      </div>
      <pre className="overflow-x-auto px-4 py-3 type-label-sm !font-mono !font-normal !leading-5 text-foreground">
        <code>{code}</code>
      </pre>
    </div>
  )
}

function StepLabel({ n, children }: { n: number; children: ReactNode }) {
  return (
    <p className="type-title-md flex items-center gap-2.5 text-foreground">
      <span aria-hidden="true" className="type-label-sm flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-primary">{n}</span>
      {children}
    </p>
  )
}

function ClientSwitcher({ value, onChange }: { value: McpClient; onChange: (value: McpClient) => void }) {
  return (
    <div role="group" aria-label="Your AI tool" className="flex w-full gap-0.5 rounded-control border border-border bg-background p-0.5 sm:max-w-lg">
      {CLIENTS.map((option) => {
        const picked = option.value === value
        return (
          <PlainButton
            key={option.value}
            type="button"
            aria-pressed={picked}
            onClick={() => onChange(option.value)}
            className={cn(
              'a47-press type-label-sm flex h-10 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-control border px-1.5 sm:type-label-md sm:px-3',
              picked ? 'border-primary bg-accent text-primary' : 'border-transparent text-muted-foreground hover-fine:bg-muted',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
            )}
          >
            {option.label}
          </PlainButton>
        )
      })}
    </div>
  )
}

function AddToCursor({ serverUrl, token }: { serverUrl: string; token: string | null }) {
  if (!token) {
    return (
      <Button type="button" disabled className="a47-press min-h-11 w-fit rounded-control px-5">
        Add to Cursor
      </Button>
    )
  }
  return (
    <Button asChild className="a47-press min-h-11 w-fit rounded-control px-5">
      <a href={cursorInstallHref(serverUrl, token)}>Add to Cursor</a>
    </Button>
  )
}

export function ApiKeysTab() {
  const [keys, setKeys] = useState<StudioApiKeyPublic[]>([])
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = useState('')
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)
  const [revokingId, setRevokingId] = useState<string | null>(null)
  const [revokeError, setRevokeError] = useState<{ id: string; message: string } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [client, setClient] = useState<McpClient>('claude')
  const [origin, setOrigin] = useState('https://a47media.com')
  const copyState = useCopy()

  const secretHeadingRef = useRef<HTMLHeadingElement>(null)
  const listHeadingRef = useRef<HTMLHeadingElement>(null)
  const keepButtonRef = useRef<HTMLButtonElement>(null)
  const revokeButtonRefs = useRef(new Map<string, HTMLButtonElement>())

  // The server URL follows the environment (stg., localhost, production).
  useEffect(() => { setOrigin(window.location.origin) }, [])
  const serverUrl = mcpServerUrl(origin)
  const skill = client === 'grokbot' ? null : a47SkillFile(client)

  const loadKeys = useCallback(async () => {
    setLoadState((current) => (current === 'ready' ? current : 'loading'))
    try {
      const response = await fetch('/api/api-keys')
      if (response.status === 401) {
        setLoadError('Your session has ended. Sign in again to manage your keys.')
        setLoadState('error')
        return
      }
      if (!response.ok) {
        setLoadError('We couldn’t load your keys.')
        setLoadState('error')
        return
      }
      const body = await response.json() as { keys?: StudioApiKeyPublic[] }
      setKeys(sortKeys(body.keys ?? []))
      setLoadState('ready')
    } catch {
      setLoadError('We couldn’t load your keys.')
      setLoadState('error')
    }
  }, [])

  useEffect(() => { void loadKeys() }, [loadKeys])

  // A new key: move focus to it so the copy step can't be missed.
  useEffect(() => { if (secret) secretHeadingRef.current?.focus() }, [secret])
  // Confirm opens on the safe choice; Keep key hands focus back to the row's Revoke once it has re-mounted.
  const refocusRevokeId = useRef<string | null>(null)
  useEffect(() => {
    if (confirmingId) {
      keepButtonRef.current?.focus()
    } else if (refocusRevokeId.current) {
      revokeButtonRefs.current.get(refocusRevokeId.current)?.focus()
      refocusRevokeId.current = null
    }
  }, [confirmingId])

  const createKey = async (event: FormEvent) => {
    event.preventDefault()
    if (creating) return
    setCreating(true)
    setCreateError(null)
    try {
      const response = await fetch('/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() }),
      })
      if (!response.ok) {
        setCreateError('We couldn’t create a key. Please try again.')
        return
      }
      const body = await response.json() as { key: StudioApiKeyPublic; secret: string }
      setSecret({ name: body.key.name, value: body.secret })
      setKeys((current) => sortKeys([body.key, ...current.filter((key) => key.id !== body.key.id)]))
      setName('')
    } catch {
      setCreateError('We couldn’t create a key. Please try again.')
    } finally {
      setCreating(false)
    }
  }

  const cancelRevoke = (id: string) => {
    refocusRevokeId.current = id
    setConfirmingId(null)
  }

  const revokeKey = async (key: StudioApiKeyPublic) => {
    if (revokingId) return
    setRevokingId(key.id)
    setRevokeError(null)
    try {
      const response = await fetch(`/api/api-keys/${key.id}/revoke`, { method: 'POST' })
      if (!response.ok) {
        setRevokeError({ id: key.id, message: 'We couldn’t revoke this key. Please try again.' })
        return
      }
      const body = await response.json().catch(() => ({})) as { key?: StudioApiKeyPublic }
      const revoked = body.key ?? { ...key, revoked_at: new Date().toISOString() }
      setKeys((current) => sortKeys(current.map((item) => (item.id === key.id ? revoked : item))))
      setConfirmingId(null)
      setAnnouncement(`${key.name} revoked. Tools using it have stopped working.`)
      listHeadingRef.current?.focus()
    } catch {
      setRevokeError({ id: key.id, message: 'We couldn’t revoke this key. Please try again.' })
    } finally {
      setRevokingId(null)
    }
  }

  const activeKeys = keys.filter((key) => !key.revoked_at)
  const revokedKeys = keys.filter((key) => key.revoked_at)
  const activeCount = activeKeys.length
  const mintedKey = secret?.value ?? null
  const cursorJson = cursorMcpJson(serverUrl, mintedKey)

  const setUpClient = (next: McpClient) => {
    setClient(next)
    document.getElementById('mcp-heading')?.scrollIntoView?.({ block: 'start' })
  }

  const renderKey = (key: StudioApiKeyPublic) => {
    const revoked = Boolean(key.revoked_at)
    const confirming = confirmingId === key.id
    const warningId = `revoke-warning-${key.id}`
    return (
      <li key={key.id} className={cn('px-5 py-4', confirming && 'bg-background')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className={cn('min-w-0', revoked && 'opacity-60')}>
            <p className="type-title-md flex flex-wrap items-center gap-2 text-foreground">
              <span className="min-w-0 break-words">{key.name}</span>
              {revoked && (
                <span className="type-caption rounded-full border border-border px-2 py-0.5 text-muted-foreground">Revoked</span>
              )}
            </p>
            <p className="type-body-sm mt-0.5 text-muted-foreground">
              <span className="type-label-sm !font-mono !font-normal">{key.prefix}…</span>
              {' · '}Created {formatDate(key.created_at)}
              {' · '}{revoked && key.revoked_at
                ? `Revoked ${formatDate(key.revoked_at)}`
                : key.last_used_at ? `Last used ${formatDate(key.last_used_at)}` : 'Never used'}
            </p>
          </div>
          {!revoked && !confirming && (
            <Button
              ref={(node) => {
                if (node) revokeButtonRefs.current.set(key.id, node)
                else revokeButtonRefs.current.delete(key.id)
              }}
              type="button"
              variant="outline"
              aria-label={`Revoke ${key.name}`}
              className="a47-press min-h-10 rounded-control"
              onClick={() => { setRevokeError(null); setConfirmingId(key.id) }}
            >
              Revoke
            </Button>
          )}
        </div>

        {confirming && (
          <div className="mt-3 flex flex-col gap-3 border-t border-border pt-3 sm:flex-row sm:items-center">
            <p id={warningId} className="type-body-sm min-w-0 flex-1 text-foreground">
              Tools using this key stop working right away. You can’t undo this.
            </p>
            <div className="flex gap-2">
              <Button
                ref={keepButtonRef}
                type="button"
                variant="ghost"
                className="a47-press min-h-10 rounded-control text-foreground"
                onClick={() => cancelRevoke(key.id)}
              >
                Keep key
              </Button>
              <Button
                type="button"
                variant="destructive"
                aria-describedby={warningId}
                disabled={revokingId === key.id}
                className="a47-press min-h-10 rounded-control"
                onClick={() => void revokeKey(key)}
              >
                {revokingId === key.id ? 'Revoking…' : 'Revoke key'}
              </Button>
            </div>
          </div>
        )}
        {revokeError?.id === key.id && <p role="alert" className="type-body-sm mt-2 text-destructive">{revokeError.message}</p>}
      </li>
    )
  }

  return (
    <div className="flex max-w-3xl flex-col gap-12">
      {/* ── API keys ─────────────────────────────────────────────────────────── */}
      <section aria-labelledby="api-keys-heading" className="flex flex-col gap-4">
        <div>
          <h3 id="api-keys-heading" className="type-title-lg text-foreground">API keys</h3>
          <p className="type-body-sm mt-1 text-muted-foreground">
            A key lets an AI tool or your own code use your A47 account, through MCP or the{' '}
            {/* ENG-2304: the same key works on the A47 Media API. */}
            <a href="/developers#api" className="underline underline-offset-2 hover:text-foreground">A47 Media API</a>. Signing out doesn’t stop it, so revoke a key here when you’re done with it.
          </p>
        </div>

        <form onSubmit={(event) => void createKey(event)} className="flex flex-col gap-3 rounded-card border border-border bg-card p-5 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor="api-key-name" className="type-label-md text-foreground">Key name</label>
            <Input
              id="api-key-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="For example, my laptop"
              maxLength={NAME_MAX}
              autoComplete="off"
              className="mt-1.5 rounded-control bg-card"
            />
          </div>
          <Button type="submit" disabled={creating} className="a47-press min-h-11 rounded-control px-5">
            {creating ? 'Creating…' : 'Create key'}
          </Button>
        </form>
        {createError && <p role="alert" className="type-body-sm text-destructive">{createError}</p>}

        {secret && (
          <div aria-labelledby="new-key-heading" role="region" className="flex flex-col gap-3 rounded-card border border-primary bg-accent p-5">
            <div>
              <h4 id="new-key-heading" ref={secretHeadingRef} tabIndex={-1} className="type-title-md text-foreground focus-visible:outline-none">
                Copy your new key
              </h4>
              <p className="type-body-sm mt-1 text-muted-foreground">
                This is the only time we show “{secret.name}”. Keep it somewhere safe, like a password manager.
              </p>
            </div>
            <div className="flex items-center gap-2 rounded-control border border-border bg-card py-2 pl-4 pr-2">
              <code data-testid="api-key-secret" className="min-w-0 flex-1 break-all type-label-sm !font-mono !font-normal !leading-5 text-foreground">{secret.value}</code>
              <CopyButton id="secret" text={secret.value} label="key" copyState={copyState} />
            </div>
            <div className="flex flex-col gap-2">
              <p className="type-label-md text-foreground">Connect a tool with this key</p>
              <div className="flex flex-wrap gap-2">
                {CLIENTS.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    variant="outline"
                    className="a47-press min-h-10 rounded-control bg-card"
                    onClick={() => setUpClient(option.value)}
                  >
                    Set up {option.label}
                  </Button>
                ))}
              </div>
            </div>
            <div>
              <Button type="button" variant="ghost" className="a47-press min-h-10 rounded-control text-foreground" onClick={() => setSecret(null)}>
                I’ve saved it
              </Button>
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <h4 ref={listHeadingRef} tabIndex={-1} className="type-label-md text-muted-foreground focus-visible:outline-none">
            Your keys{loadState === 'ready' && keys.length > 0 ? ` · ${activeCount} active` : ''}
          </h4>

          {loadState === 'loading' && (
            <p role="status" className="type-body-sm rounded-card border border-border bg-card px-5 py-6 text-muted-foreground">Loading keys…</p>
          )}

          {loadState === 'error' && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card border border-border bg-card px-5 py-4">
              <CircleAlert className="size-5 shrink-0 text-destructive" aria-hidden="true" />
              <p className="type-body-sm min-w-0 flex-1 text-foreground">{loadError}</p>
              <Button type="button" variant="outline" className="a47-press min-h-10 rounded-control" onClick={() => void loadKeys()}>
                Try again
              </Button>
            </div>
          )}

          {loadState === 'ready' && keys.length === 0 && (
            <p className="type-body-sm rounded-card border border-dashed border-border px-5 py-6 text-muted-foreground">
              No keys yet. Create one to connect Claude, Cursor, Codex or Grok Bot.
            </p>
          )}

          {loadState === 'ready' && keys.length > 0 && activeKeys.length === 0 && (
            <p className="type-body-sm rounded-card border border-dashed border-border px-5 py-6 text-muted-foreground">
              No active keys. Create one to connect an AI tool.
            </p>
          )}

          {loadState === 'ready' && activeKeys.length > 0 && (
            <ul role="list" aria-label="API keys" className="divide-y divide-border overflow-hidden rounded-card border border-border bg-card">
              {activeKeys.map(renderKey)}
            </ul>
          )}

          {loadState === 'ready' && revokedKeys.length > 0 && (
            <Accordion type="single" collapsible className="rounded-card border border-border bg-card">
              <AccordionItem value="revoked" className="border-b-0">
                <AccordionTrigger className="type-label-md px-5 py-3 text-muted-foreground hover:no-underline">
                  Revoked keys ({revokedKeys.length})
                </AccordionTrigger>
                <AccordionContent className="pb-0">
                  <ul role="list" aria-label="Revoked API keys" className="divide-y divide-border border-t border-border">
                    {revokedKeys.map(renderKey)}
                  </ul>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          )}
        </div>
      </section>

      {/* ── Connected apps (ENG-1986) ────────────────────────────────────────── */}
      <ConnectedApps />

      {/* ── Connect with MCP ─────────────────────────────────────────────────── */}
      <section aria-labelledby="mcp-heading" className="flex flex-col gap-4">
        <div>
          <h3 id="mcp-heading" className="type-title-lg text-foreground">Connect with MCP</h3>
          <p className="type-body-sm mt-1 text-muted-foreground">
            MCP is how AI tools like Claude, Cursor, Codex and Grok Bot use other apps. Add A47 once, then ask for your media in chat.
          </p>
        </div>

        <div className="flex flex-col gap-6 rounded-card border border-border bg-card p-5">
          <ClientSwitcher value={client} onChange={setClient} />

          {client === 'cursor' && (
            <>
              <div className="flex flex-col gap-3">
                <StepLabel n={1}>Add A47 to Cursor</StepLabel>
                <p className="type-body-sm text-muted-foreground">
                  {mintedKey
                    ? 'Cursor opens and asks you to confirm. This uses the key shown above. We do not keep that key after you leave this page.'
                    : 'Create a key above first. We show the key once, and this button needs it.'}
                </p>
                <AddToCursor serverUrl={serverUrl} token={mintedKey} />
              </div>
              <div className="flex flex-col gap-3">
                <StepLabel n={2}>Or copy mcp.json</StepLabel>
                <p className="type-body-sm text-muted-foreground">
                  Paste this into ~/.cursor/mcp.json, then restart Cursor.
                  {mintedKey ? ' This copy includes your key. Don’t commit the file.' : ' It reads the key from A47_API_KEY.'}
                </p>
                <CodeBlock id="cursor-json" code={cursorJson} caption="~/.cursor/mcp.json" label="mcp.json" idleLabel="Copy mcp.json" copyState={copyState} />
              </div>
            </>
          )}

          {client === 'claude' && (
            <>
              <div className="flex flex-col gap-3">
                <StepLabel n={1}>Open Claude and confirm the URL</StepLabel>
                <p className="type-body-sm text-muted-foreground">
                  The button fills in the name A47 and this site’s server URL. Check that URL before you add it. Claude runs this connector on Anthropic’s cloud, not on your computer.
                </p>
                <p className="type-body-sm text-muted-foreground">
                  Claude.ai will open A47 and ask you to sign in, then Allow. That is your account, not the a47_live_ key. Keep the key for Claude Code below.
                </p>
                <Button asChild variant="outline" className="a47-press min-h-11 w-fit rounded-control bg-card px-5">
                  <a href={claudeConnectorHref(serverUrl)} target="_blank" rel="noreferrer">Open in Claude</a>
                </Button>
              </div>
              <div className="flex flex-col gap-3">
                <StepLabel n={2}>Claude Code in the terminal</StepLabel>
                <p className="type-body-sm text-muted-foreground">
                  This path does send the key. Set {KEY_ENV} first, then run this.
                </p>
                <CodeBlock id="claude-code" code={claudeCodeCommand(serverUrl)} caption="Terminal" label="the Claude Code command" copyState={copyState} />
              </div>
            </>
          )}

          {client === 'grokbot' && (
            <>
              <div className="flex flex-col gap-3">
                <StepLabel n={1}>Copy the server URL</StepLabel>
                <p className="type-body-sm text-muted-foreground">
                  This address is Streamable HTTP for the site you are on. Production is https://a47media.com/api/mcp. Staging is https://stg.a47media.com/api/mcp.
                </p>
                <CodeBlock id="grok-url" code={serverUrl} caption="Server URL" label="the Grok Bot server URL" idleLabel="Copy server URL" copyState={copyState} />
              </div>
              <div className="flex flex-col gap-3">
                <StepLabel n={2}>Add a custom connector</StepLabel>
                <p className="type-body-sm text-muted-foreground">
                  In Grok Bot, add a custom connector. Name it A47. Choose Remote HTTPS. Paste the server URL. Add the header below. Leave the OAuth client id empty. There is no install link.
                </p>
                <p className="type-body-sm text-muted-foreground">
                  {mintedKey
                    ? 'This header uses the key shown above. Paste it into the connector, not into a chat. We do not keep that key after you leave this page.'
                    : 'Create a key above first. This header stays a placeholder until that key is on this page.'}
                </p>
                <CodeBlock id="grok-header" code={grokBotAuthorizationHeader(mintedKey)} caption="HTTP header" label="the Authorization header" idleLabel="Copy header" copyState={copyState} />
              </div>
            </>
          )}

          {client === 'codex' && (
            <>
              <div className="flex flex-col gap-3">
                <StepLabel n={1}>Save your key as {KEY_ENV}</StepLabel>
                <p className="type-body-sm text-muted-foreground">
                  {mintedKey
                    ? 'Add this line to your shell profile (for example ~/.zshrc). On Windows Command Prompt, use set instead of export.'
                    : 'Create a key above, then copy this line with your own key. On Windows Command Prompt, use set instead of export.'}
                </p>
                <CodeBlock id="env" code={keyExportLine(mintedKey)} caption="~/.zshrc" label="the export line" copyState={copyState} />
              </div>
              <div className="flex flex-col gap-3">
                <StepLabel n={2}>Add A47 with Codex</StepLabel>
                <p className="type-body-sm text-muted-foreground">Run this after {KEY_ENV} is set. Codex reads the key from that variable.</p>
                <CodeBlock id="codex-cli" code={codexAddCommand(serverUrl)} caption="Terminal" label="the Codex command" copyState={copyState} />
              </div>
              <div className="flex flex-col gap-3">
                <StepLabel n={3}>Or edit the Codex config</StepLabel>
                <p className="type-body-sm text-muted-foreground">
                  Optional.{mintedKey ? ' This copy includes your key, so you can skip the export line. Don’t commit the file.' : ''} In the ChatGPT desktop app, open Settings → MCP servers → Add → Streamable HTTP and paste the same server URL. If it asks you to sign in, that opens A47 (OAuth). The desktop app also shares ~/.codex/config.toml with Codex for this key-based CLI path.
                </p>
                <CodeBlock id="codex-toml" code={codexToml(serverUrl, mintedKey)} caption="~/.codex/config.toml" label="the Codex config" copyState={copyState} />
              </div>
            </>
          )}

          {skill && client !== 'grokbot' && (
            <div className="flex flex-col gap-3">
              <StepLabel n={client === 'codex' ? 4 : 3}>Download the A47 Generate skill</StepLabel>
              <p className="type-body-sm text-muted-foreground">
                Save the file as <code className="type-label-sm !font-mono !font-normal text-foreground">{skill.path}</code>. In a new chat, type <code className="type-label-sm !font-mono !font-normal text-foreground">/a47-generate</code>. For an image, Cursor and Claude open choice cards for shape, model, quality, and how many. Codex asks those same options as text.
              </p>
              <Button type="button" variant="outline" className="a47-press h-8 w-fit rounded-control bg-card" onClick={() => downloadSkill(client)}>
                Download a47-generate skill
              </Button>
            </div>
          )}

          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <div className="flex items-center gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
                <span className="type-label-md shrink-0 text-muted-foreground">Server URL</span>
                <code className="min-w-0 break-all type-label-sm !font-mono !font-normal text-foreground">{serverUrl}</code>
              </div>
              <CopyButton id="server-url" text={serverUrl} label="server URL" copyState={copyState} />
            </div>
            <div className="flex items-center gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-3">
                <span className="type-label-md shrink-0 text-muted-foreground">For an AI tool</span>
                <code className="min-w-0 break-all type-label-sm !font-mono !font-normal text-foreground">{origin}/llms.txt</code>
              </div>
              <CopyButton id="llms" text={`${origin}/llms.txt`} label="instructions link" copyState={copyState} />
            </div>
          </div>
        </div>
      </section>

      {/* ── What it can do ───────────────────────────────────────────────────── */}
      <section aria-labelledby="mcp-tools-heading" className="flex flex-col gap-4">
        <div>
          <h3 id="mcp-tools-heading" className="type-title-lg text-foreground">What it can do</h3>
          <p className="type-body-sm mt-1 text-muted-foreground">
            Looking files up is free. Making an image, video, or sound scene spends the same usage as the app. After the skill is installed, try: “/a47-generate Make an image of a blue ball.”
          </p>
        </div>
        <ul role="list" aria-label="MCP tools" className="divide-y divide-border rounded-card border border-border bg-card">
          {MCP_PUBLIC_TOOLS.map((tool) => (
            <li key={tool.name} className="flex flex-col gap-0.5 px-5 py-3.5 sm:flex-row sm:items-baseline sm:gap-4">
              <code className="shrink-0 type-label-sm !font-mono !font-normal text-foreground sm:w-52">{tool.name}</code>
              <span className="type-body-sm text-muted-foreground">{tool.line}</span>
            </li>
          ))}
        </ul>
      </section>

      <p role="status" className="sr-only">{announcement}</p>
    </div>
  )
}
