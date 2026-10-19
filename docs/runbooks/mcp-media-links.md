# Personal media links over MCP

*Last updated: 2026-10-19.*

This connection lets Cursor (or any MCP client) look up one person's files, and start an image, a video, or a sound scene on that same account. Starting a file spends credits. It does not publish.

The server is `POST` and `GET` `/api/mcp` on the app already running at `http://localhost:3000`. Server name: `a47`.

## The account id and the key are different

`429f22b4-d2b8-49b5-a38f-a2d797d15ced` is the Haris publisher id on staging. Pass it to the mint script. It is not the API key.

The API key is the one line the script prints. It starts with `a47_`. The database stores a hash of that line. The script does not print it again.

## 1. Mint a key

From the repo, with `.env.local` already holding `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (staging, ref `tizwxetsanhgrwuzldim`):

```bash
node scripts/mint-api-key.mjs 429f22b4-d2b8-49b5-a38f-a2d797d15ced
```

For anyone else, the argument is their `publishers.id`.

In the app, open Settings → API & MCP (`/dashboard/settings?tab=api`). Create key shows the `a47_live_` line once. That key has `media:read` and `media:write`. **Add to Cursor** on that page opens Cursor’s install prompt with the key. Claude.ai and ChatGPT sign in with OAuth (no key). Claude Code and Codex CLI still use the key. A skill file downloads for the app you picked (`a47-generate`); the server URL follows the site you are on. Public instructions, with no key in them, are at `/llms.txt`.

The script below is the local stand-in. It inserts a live `api_keys` row named `mcp-dev` with the same two scopes. An older `videos:read` key does not open this server.

Copy the printed line into a password store. Do not commit it, and do not put it in the repo `.mcp.json`.

## 2. Point Cursor at localhost

`npm run dev` must be running on this branch.

Put this in `~/.cursor/mcp.json` (global) or `.cursor/mcp.json` (this project only):

```json
{
  "mcpServers": {
    "a47": {
      "url": "http://localhost:3000/api/mcp",
      "headers": {
        "Authorization": "Bearer a47_PASTE_THE_PRINTED_LINE"
      }
    }
  }
}
```

Reload MCP servers in Cursor. A missing or revoked key answers `401`.

## 2b. Claude.ai / ChatGPT (OAuth)

Do not paste the API key. Add `https://stg.a47media.com/api/mcp` as a custom connector. Claude or ChatGPT opens A47 in the browser. Sign in (Google or email), click Allow. Tools then run as that publisher.

Discovery URLs (must 200):

- `https://stg.a47media.com/.well-known/oauth-protected-resource`
- `https://stg.a47media.com/.well-known/oauth-authorization-server`

Apply `supabase/migrations/20261001_mcp_oauth.sql` on the target database before the first Connect.

Cursor / Claude Code / Codex CLI keep using the `a47_live_` key. Both auth methods work on the same `/api/mcp`.

## 3. What to ask

Talk normally. Cursor calls the tools. Useful asks:

- "List my newest images."
- "List my newest 3 videos."
- "Get the link for image `<uuid>`."
- "Is video job `<uuid>` ready?"

The person is whoever owns the key. A header or a publisher id inside the question does not switch accounts. Someone else's row comes back as `not found`.

## What it can do

Read tools do not spend credits. Start tools do. They use the same library reads as `/api/v1`.

| Tool | You give it | You get back |
|---|---|---|
| `list_library_links` | Optional `type`: `image`, `video`, or `voice`. Optional `limit` from 1 to 10. Default 10. | `Ready files: N`, then each file as a type, a link, and `id:`. Items with no file are skipped. No items: `No ready files.` |
| `get_generation_link` | `kind` (`image`, `video`, or `voice`) and the generation `id`. | `Image ready` (or Video, or Voice), the link, and `id:`. `Not ready` when that row has no file. `Not found` when this account has no such item. |
| `get_video_job_link` | A video generation `id` (`ai_video_generations.id`). | `Video ready`, the link, and `id:`. Otherwise `Not ready` or `Not found`. |

`show_media_gallery` uses the same library read. Optional `type` (`image`, `video`, or `voice`), `limit` from 1 to 12, and `cursor`. The text is the same ready-file list as `list_library_links`. `structuredContent` has ids, types, titles, status, and dates, and no file URLs. It can include rows that are not ready yet. claude.ai, Claude Desktop, ChatGPT, and Cursor draw the gallery when the host sends UI initialize and the tool result. Codex CLI and Claude Code list title, id, type, and status from `structuredContent`.

`start_image`, `start_video`, `start_sound_scene`, `get_generation_link`, `get_video_job_link`, and `get_sound_scene_link` also open one file in the chat on hosts that draw MCP Apps. The view shows Processing while the job runs, then the image, video, or audio. Codex CLI and Claude Code do not draw that view. They still get the text, the link, and, for a finished image, the picture in the tool result. Those six tools do not send `structuredContent`.

Each tool description also tells the calling agent how to show that text: one plain sentence, a clickable link with the type as the label, and the id on the next line. Studio files are returned as a signed link that opens.

In a new chat, type `/a47` and then the ask, for example `/a47 list my newest images`. That loads [`.claude/skills/a47/SKILL.md`](../../.claude/skills/a47/SKILL.md), which routes media asks to the same reply rules. The tools still work if the skill is not loaded.

`Not found` also covers a bad id and a row that belongs to someone else. Voice files live in storage. A voice lookup signs that path when `audio_url` is empty.

## Starting a file

These tools spend credits on the key's account. The key needs scope `media:write` as well as `media:read`. A `media:read` token can still look files up. Calling a spend tool without `media:write` returns HTTP 403 and `WWW-Authenticate: Bearer error="insufficient_scope", scope="media:read media:write"` so the client can ask for create access again. The consent screen offers "View and create media (uses credits)", on when the client asked for write.

| Tool | You give it | You get back |
|---|---|---|
| `start_image` | A prompt. | Waits, spends 1 credit, then `Image ready` and the link. |
| `start_video` | A prompt. | Spends 3 credits and starts a 3-second video. Poll `get_video_job_link`. |
| `start_sound_scene` | A prompt. | Spends 1 credit and starts a 5-second sound scene. Poll `get_sound_scene_link`. |
| `get_sound_scene_link` | The sound scene id. | `Sound scene ready` and the link, or `Not ready`. |

## What it does not do

[ENG-745](https://linear.app/a47-media/issue/ENG-745/mcp-add-the-mcp-server) is the larger goal: one tool per live `/api/v1` route.

Still only on `/api/v1`, not on this MCP server:

- Voiceover, music, credits balance, publishing, review, workspaces, and the feed
