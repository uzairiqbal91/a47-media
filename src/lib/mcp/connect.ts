/**
 * Personal media MCP connect snippets (ENG-936).
 *
 * Cursor's install link base64-encodes the server object only (`url` + `headers`).
 * Wrapping that object in `{ a47: { ... } }` makes the install fail. The name
 * travels in the `name` query param, not inside the JSON.
 */

import { ADS_USAGE_GUIDE, a47SkillFile, type McpHarness } from '@/lib/mcp/public-tools'
import { brandsOpenToCustomers } from '@/lib/workspace/brand-launch'

export const MCP_PATH = '/api/mcp'
export const KEY_ENV = 'A47_API_KEY'
export const MCP_SERVER_NAME = 'a47'

const CURSOR_INSTALL_PREFIX = 'cursor://anysphere.cursor-deeplink/mcp/install'

export function mcpServerUrl(origin: string): string {
  return `${origin.replace(/\/$/, '')}${MCP_PATH}`
}

/** Remote server entry for Cursor mcp.json and the install deeplink. */
export function cursorServerConfig(serverUrl: string, token: string | null): {
  url: string
  headers: { Authorization: string }
} {
  const authorization = token ? `Bearer ${token}` : `Bearer \${env:${KEY_ENV}}`
  return { url: serverUrl, headers: { Authorization: authorization } }
}

/** Fallback file contents. Includes the minted key only when one is on screen. */
export function cursorMcpJson(serverUrl: string, token: string | null): string {
  return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: cursorServerConfig(serverUrl, token) } }, null, 2)
}

function base64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** Official Cursor MCP install deeplink. `token` is the raw `a47_live_` key. */
export function cursorInstallHref(serverUrl: string, token: string): string {
  const encoded = base64Utf8(JSON.stringify(cursorServerConfig(serverUrl, token)))
  const params = new URLSearchParams({ name: MCP_SERVER_NAME, config: encoded })
  return `${CURSOR_INSTALL_PREFIX}?${params.toString()}`
}

/** Prefills name and URL. Claude does not receive the personal key from this link. */
export function claudeConnectorHref(serverUrl: string): string {
  const params = new URLSearchParams({
    modal: 'add-custom-connector',
    connectorName: 'A47',
    connectorUrl: serverUrl,
  })
  return `https://claude.ai/customize/connectors?${params.toString()}`
}

export function claudeCodeCommand(serverUrl: string): string {
  return `claude mcp add --transport http ${MCP_SERVER_NAME} ${serverUrl} \\\n  --header "Authorization: Bearer $${KEY_ENV}"`
}

/** Flag verified against Codex CLI `mcp add`: `--bearer-token-env-var`. */
export function codexAddCommand(serverUrl: string): string {
  return `codex mcp add ${MCP_SERVER_NAME} --url ${serverUrl} --bearer-token-env-var ${KEY_ENV}`
}

/** Includes the minted key as a static header only when one is on screen; otherwise reads KEY_ENV. */
export function codexToml(serverUrl: string, token: string | null = null): string {
  const auth = token
    ? `http_headers = { Authorization = "Bearer ${token}" }`
    : `bearer_token_env_var = "${KEY_ENV}"`
  return `[mcp_servers.${MCP_SERVER_NAME}]\nurl = "${serverUrl}"\n${auth}`
}

export function keyExportLine(token: string | null): string {
  return `export ${KEY_ENV}="${token ?? 'a47_live_…'}"`
}

/** Header for a Grok Bot custom connector. The minted key is included only when one is on screen. */
export function grokBotAuthorizationHeader(token: string | null): string {
  return `Authorization: Bearer ${token ?? 'a47_live_…'}`
}

export function skillPaths(): Record<McpHarness, string> {
  return {
    claude: a47SkillFile('claude').path,
    cursor: a47SkillFile('cursor').path,
    codex: a47SkillFile('codex').path,
  }
}

/** Public instructions. Never includes a real key. */
/** ENG-2119: how brands work in chat, shown once the launch switch opens them to customers. */
const BRANDS_GUIDE = `Each brand this account makes is its own workspace, with its own voice, look, ads and connected social accounts. Before the first ad for a brand that is not on \`list_workspaces\`, ask "Which brand is this for? What's its website?", then call \`add_brand\` with its name and website (up to 5 brands; free). A new brand is locked until its voice is set up: \`set_up_brand_voice\` asks three short questions, and, when add_brand did not save a website, one more: "Which page should the Reels use? A product page is best. A website is fine if there is no product page." Pass that page as link. If they have no page, leave link out and the voice still finishes. It drafts the voice, and the person approves it (free; 5 drafts a day for each brand, and drafts used on a brand you archived still count for 24 hours). To change a brand's voice later, call \`set_up_brand_voice\` with only its \`workspaceId\`. To remove one, \`archive_brand\` asks first, then archives it and frees a slot; nothing is deleted. Ads for a brand are paid from this account's usage. Each brand's ads, posts and social accounts are on a47media.com under Brands.`

export function llmsTxt(origin: string): string {
  const serverUrl = mcpServerUrl(origin)
  const skills = skillPaths()
  const pageUrl = `${origin.replace(/\/$/, '')}/llms.txt`
  // ENG-2298: /llms.txt prints the llmstxt.org header (src/lib/agent-ready/site-guide.ts) above this guide.
  // Kept out of this module because client components import it.
  return `## Connect the A47 MCP

Connect Claude, Cursor, Codex, or Grok Bot to one person's A47 media. The server can list files and start an image, a video, or a sound scene. Starting a file uses the account's usage (counted in dollars).

Server URL: ${serverUrl}
Transport: Streamable HTTP
Auth for Cursor, Claude Code, Codex CLI, and Grok Bot: Authorization: Bearer <your a47_live_ key>
Auth for Claude.ai and ChatGPT: sign in on A47 (OAuth). No key.

Create a key in the app at ${origin.replace(/\/$/, '')}/dashboard/settings?tab=api (Settings → API & MCP). The full key is shown once. Do not commit it.

## Cursor

After the key is created, Settings shows Add to Cursor. That opens Cursor's install prompt. The install config is the server object only (url and Authorization header), not wrapped in a name.

Fallback ~/.cursor/mcp.json:

${cursorMcpJson(serverUrl, null)}

## Claude

Open this link, then confirm the URL before adding:

${claudeConnectorHref(serverUrl)}

Claude.ai will open A47 in the browser. Sign in and click Allow. That is OAuth. It does not use the a47_live_ key.

Claude Code, in a terminal, still uses the key. After A47_API_KEY is set:

${claudeCodeCommand(serverUrl)}

## Codex

Set the key, then add the server:

${keyExportLine(null)}
${codexAddCommand(serverUrl)}

Optional ~/.codex/config.toml:

${codexToml(serverUrl)}

ChatGPT desktop: Settings → MCP servers → Add → Streamable HTTP, and the same server URL. When it asks you to sign in, that is OAuth on A47. The desktop app also shares ~/.codex/config.toml with Codex for the key-based CLI path.

ChatGPT on the web: turn on developer mode, then Settings → Connectors → Add custom connector, and paste the same server URL. Sign in on A47 when asked. Developer mode draws the gallery. The Codex CLI does not.

## Grok Bot

In Grok Bot, add a custom connector. Name it A47. Choose Remote HTTPS. Paste this server URL:

${serverUrl}

Add one HTTP header. The name is Authorization. The value is Bearer, a space, then the key. Leave the OAuth client id empty. There is no install link. Create the key in Settings first. Paste the header into the connector, not into the chat.

Authorization: Bearer <your a47_live_ key>

Production server: https://a47media.com/api/mcp
Staging server: https://stg.a47media.com/api/mcp

Use the server URL at the top of this page. It matches the site you are reading.

## Video

A prompt-only \`start_video\` stays Kling 3.0, 3 seconds, 720p, 16:9, silent. \`estimate_video_cost\` returns one line and \`confirmedUsageCents\`. Any other option needs that quote. An account can have 2 videos generating at once. \`list_video_models\` is there when they ask which models exist. A picture already in the library is \`pick_reference\`. The card shows recent pictures, the price, and Generate. If the card is not visible, pass the number as \`referenceChoice\`. A photo attached in ChatGPT is the \`photo\` argument on \`start_video\` and \`start_image\`. On any other host, including when the photo is the first message of a new chat, call \`save_chat_photo\` on that same turn. The card continues. The tool text includes the generation id and a Check link. Show both when the card is not visible. When the card is visible, do not repeat the id. Pass the same \`idempotencyKey\` when retrying a start.

## Ads
${brandsOpenToCustomers() ? `
${BRANDS_GUIDE}
` : ''}
${ADS_USAGE_GUIDE}

\`my_brand\` reads this account's colours, logo, fonts, written voice and chosen style. Pass \`colors\`, \`logoUrl\` or \`voice\` to change only those. Leave a field out to keep it.${brandsOpenToCustomers() ? ' Once this account makes brands, it lists them instead and changes nothing.' : ''}

\`usage_left\` says how much usage this account has left this week, and how much it has used. Free. It reads this account only.

\`list_workspaces\` lists the workspaces on this account: id, name, timezone, whether it is live, whether its Brand Setup is complete (and which parts are missing or need a check), and a link to open each one. Free. Leave \`workspace_id\` out of a tool when this account has one workspace, or one personal workspace. The reply names the one it used.

\`list_ad_templates\` lists nine hook patterns (H1–H9, the kinds of opening), one template per ad format (talking head, unboxing, reaction, before and after, presenter, motion, versus, problem, reveal, POV, texture, storytime, routine, tutorial) and the styles they run in. Filter it by \`category\`, \`audience\` or \`needs\`. Every ad is 9:16, 15 seconds by default. Talking head, presenter, storytime and routine go to 30 seconds; other templates stop at 20. Under 10 seconds \`plan_ad\` makes a cut-down. \`plan_ad\` takes a template, an optional style, a \`goal\` (awareness, sales or leads), an optional \`hookPattern\` and a short brief (\`product\` is a name, not a URL: no product link is required; also problem, hook, offer, cta, claim), with optional \`music\` for the background music (instruments, feel and tempo, never an artist or a song), and returns the prompt, the \`start_video\` arguments and the captions to burn in after. It starts nothing. Quote with \`estimate_video_cost\`, then start with \`confirmedUsageCents\`. If \`missing\` lists offer or cta, ask for them first. Every claim, number, price, review line and comparison in an ad comes from the client's brief or product page, or it is left out. A claim in the brief is the hook caption, whatever the hook pattern, and hook is then left out of missing. A problem the brief does not give is left off the captions and the prompt. Never write one from your own knowledge. It also offers to enhance the prompt with the brand's look. That is quoted in \`enhanced.usage\` and charged only when \`plan_ad\` is called again with \`confirmedUsageCents\`. \`enhance: false\` skips it.

\`make_ad\` takes a product link and makes one Seedance 2.5 ad, 9:16, 15 seconds, or three ads and a length when they ask. Optional \`template\` and \`style\` use the same names as \`plan_ad\`, such as reveal and bold-motion. When they are left out, footwear and apparel use reveal, and skincare and beauty use talking head. The quote names the product, the image read from that page, the template, each ad's opening line, written in the brand's voice to stop the scroll, and its on-screen lines, taken from the product page. If the page had no product image, nothing is quoted. Show the opening lines with the price, then pass \`confirmedUsageCents\`, the quote's \`quoteRef\` and the same \`hooks\` and \`benefits\` to start. To change a line, pass the line they want in \`hooks\` instead (one short line per ad, no numbers or claims that are not on the product page). Pass \`offer\` only when the person gave one, word for word: it goes on the ad and its end card with the product and the brand's logo (not on a Reel), and the yes passes the same \`offer\` back; a different one gets a fresh quote and no charge. The ads save to the library. On-screen captions from the plan are burned in after the file is saved. Nothing is posted. If a brand kit exists, the ad uses it. Pass \`workspaceId\` when the ad is for a brand workspace (from \`list_workspaces\`): the video, its captions and its check use that brand, and a workspace the person cannot use, or a brand whose voice is not set up yet, is refused before any quote. Without it, ${brandsOpenToCustomers() ? "it uses the person's only brand and names it in the quote, or asks which brand when they have several or none (nothing is quoted then)" : "the ad uses the person's own brand"}. Pass the same \`idempotencyKey\` on retry. Staff only: \`mode: "reel"\` makes an unpaid post meant to be watched and shared instead: 15 to 20 seconds, no offer or shop line, ending on a send line. When the automatic ad check is on, each ad (not a Reel) is checked once it is ready, at no charge, the reply says so, and \`get_generation_link\` shows the result.

\`check_ad\` checks an ad in this library before it is posted. Pass \`mediaId\`: the id from \`make_ad\`, \`start_video\` or \`list_library_links\`. \`adId\` is only for a draft post from \`list_ready_posts\`. It only checks this account's own ads. It covers brand, hook, offer, call to action, length, captions, payoff, sound, AI-video mistakes, caption accuracy, product match and whether a plan_ad video follows its plan. Staff only: \`mode: "reel"\` checks an unpaid Reel instead of an ad: no offer or call to action; any visual worth looking at counts as the hook; captions fail only when the creator speaks without words on screen (borrowed audio such as a song or film clip does not count); promise by 5 s, a change every 3 to 5 s, a send line, a loop back to the first frame, and 15 to 20 s, all of which only warn for now. The first call quotes. Pass that \`quoteId\` to run the check. The reply leads with one sentence, pass or fail, then a short fix for each miss. A brand with no saved rules is skipped and does not fail the ad.

\`resize_ad\` takes an ad already in this library (the id from \`make_ad\`). It reframes it to 9:16, 1:1, 16:9 or 4:5, or sharpens it to 1080p, or both. An explicit shape reframes a clip of up to 10 seconds. With no options, a clip of 10 seconds or less that is not already 1:1 becomes 1:1, and a longer clip is sharpened (up to 60.5 seconds). The length is the server's probe. A 720p reframe is 27 cents a started second, with no tax (9.00 seconds is 243 cents; over 9 seconds up to 10 is 270 cents). The first call quotes one price. Pass \`quoteId\` and \`confirmedUsageCents\` to start. The new file saves to the library. Nothing is posted.
## Voice

\`start_speech\` reads text in a stock voice. A plain request uses Maia. The tool quotes the price in one line. Pass \`confirmedUsageCents\` to spend. \`list_voices\` is there when they ask which voices exist. Pass the same \`idempotencyKey\` on retry. A long script returns an id. Poll \`get_generation_link\`.

## Gallery

\`show_media_gallery\` draws the library inside the chat on claude.ai, Claude Desktop, ChatGPT, and Cursor. Those hosts send UI initialize and deliver the tool result to the view. Codex CLI and Claude Code do not draw UI. They read \`structuredContent\` for title, id, type, and status. That JSON has no file URLs, and it can include rows that are not ready yet. The tool text is the same ready-file list as \`list_library_links\`. Ask \`get_generation_link\` for one file.

## Skills

- Claude: ${skills.claude}
- Cursor: ${skills.cursor}
- Codex: ${skills.codex}

In a new chat, type /a47-generate.

## Ask Codex to connect using this page

Read ${pageUrl} and connect the A47 MCP server named a47. Use the server URL and the codex mcp add command on this page. Ask me for the A47_API_KEY value. Do not invent a key, and do not write the key into a file that will be committed.
`
}
