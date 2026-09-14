'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { PREVIEW_CONNECTOR_PLATFORMS } from '@/lib/mission-control/preview/types'
import type { PreviewClientSlug, PreviewConnectorPlatform } from '@/lib/mission-control/preview/types'
import { PreviewConnectorDialog } from './PreviewConnectorDialog'
import { usePreviewSession } from './PreviewSessionProvider'

export function PreviewConnectors({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  return <ConnectorList key={clientSlug} clientSlug={clientSlug} />
}

function ConnectorList({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  const { state, commitPatch } = usePreviewSession()
  const [selected, setSelected] = useState<PreviewConnectorPlatform | null>(null)
  const client = state.clients[clientSlug]

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-2xl font-semibold text-foreground">Connectors</h2>
        <p className="mt-2 text-sm text-muted-foreground">Try fictional accounts for {client.name}. Connections are simulated for this preview session.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {PREVIEW_CONNECTOR_PLATFORMS.map((platform) => {
          const connector = client.connectors[platform]
          const label = platform === 'linkedin' ? 'LinkedIn' : 'Instagram'
          return (
            <section key={platform} aria-labelledby={`preview-connector-${platform}`} className="space-y-4 rounded-2xl border border-border bg-card p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 id={`preview-connector-${platform}`} className="font-medium text-foreground">{label}</h3>
                <span className="rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground">{connector.connected ? 'Connected' : 'Not connected'}</span>
              </div>
              <p className="text-sm text-muted-foreground">{connector.connected ? connector.accountName : 'Choose a fictional account to try this connection.'}</p>
              {connector.connected ? (
                <Button variant="outline" className="min-h-11" aria-label={`Disconnect ${label}`} onClick={() => {
                  void commitPatch({ type: 'connector.connection.set', clientSlug, platform, connected: false, accountName: null })
                }}>Disconnect</Button>
              ) : <Button className="min-h-11" aria-label={`Connect ${label}`} onClick={() => setSelected(platform)}>Connect {label}</Button>}
            </section>
          )
        })}
      </div>
      {selected && <PreviewConnectorDialog clientSlug={clientSlug} platform={selected} onClose={() => setSelected(null)} />}
    </div>
  )
}
