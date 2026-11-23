import type { Metadata } from 'next'
import { headers } from 'next/headers'
import {
  DEVELOPERS_H1,
  DEVELOPERS_INTRO,
  DEVELOPERS_META,
  USAGE_RULES,
  apiExample,
  apiFacts,
  connectSteps,
  developerResources,
  toolGroups,
} from '@/lib/agent-ready/developer-guide'
import { originFromHeaderList } from '@/lib/net/request-origin'
import { SITE_OG_IMAGE } from '@/lib/seo/site'

// /developers (ENG-2298, ENG-2304): the A47 Media API and the A47 MCP server, in the legal pages' layout.
// Copy lives in src/lib/agent-ready/developer-guide.ts, which also builds this page's Markdown version.
export const metadata: Metadata = {
  title: { absolute: `${DEVELOPERS_META.title} | A47 Media` },
  description: DEVELOPERS_META.description,
  alternates: { canonical: '/developers' },
  openGraph: { title: DEVELOPERS_META.title, description: DEVELOPERS_META.description, url: '/developers', images: [SITE_OG_IMAGE] },
}

export default async function DevelopersPage() {
  // Host-aware, like llms.txt: staging shows the staging server URL.
  const origin = originFromHeaderList(await headers())
  const serverUrl = `${origin}/api/mcp`
  return (
    <div className="wrap page">
      <header className="page-head">
        <h1>{DEVELOPERS_H1}</h1>
        <p className="meta">{DEVELOPERS_INTRO}</p>
      </header>

      <article className="legal">
        <section>
          <h2>A47 MCP server</h2>
          <ul>
            <li>Server URL: <code>{serverUrl}</code></li>
            <li>Transport: Streamable HTTP</li>
            <li>Sign-in: OAuth on Claude.ai and ChatGPT. Every other client sends <code>Authorization: Bearer &lt;a47_live_ key&gt;</code>.</li>
            <li>Scopes: <code>media:read</code> to list and read, <code>media:write</code> to spend usage.</li>
            <li>
              Keys: create one in <a href="/dashboard/settings?tab=api">Settings → API &amp; MCP</a>. The full key is shown once.
              Never commit it.
            </li>
          </ul>
        </section>

        <section>
          <h2>Connect</h2>
          <ul>
            {connectSteps(origin).map((step) => (
              <li key={step.client}><strong>{step.client}:</strong> {step.how}{step.command && <> <code>{step.command}</code></>}</li>
            ))}
          </ul>
        </section>

        <section>
          <h2>Tools</h2>
          {toolGroups().map((group) => (
            <div key={group.heading}>
              <h3>{group.heading}</h3>
              <ul>
                {group.tools.map((tool) => (
                  <li key={tool.name}><code>{tool.name}</code>: {tool.does}</li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        <section>
          <h2>Usage and cost</h2>
          <ul>
            {USAGE_RULES.map((rule) => <li key={rule}>{rule}</li>)}
          </ul>
        </section>

        <section id="api">
          <h2>A47 Media API</h2>
          <ul>
            {apiFacts(origin).map((fact) => (
              <li key={fact.label}><strong>{fact.label}:</strong> {fact.value}</li>
            ))}
          </ul>
          <p>Example:</p>
          <p><code>{apiExample(origin)}</code></p>
        </section>

        <section>
          <h2>Resources</h2>
          <ul>
            {developerResources(origin).map((item) => (
              <li key={item.href}><a href={item.href}>{item.label}</a>: {item.note}</li>
            ))}
          </ul>
        </section>
      </article>
    </div>
  )
}
