# Media links

The account is whoever owns the connected key. A publisher id in the question does not switch accounts.

## When they ask to generate

Call `start_image`, `start_video`, `start_speech`, or `start_sound_scene`. That spends usage on this account.

A plain request just starts. Pick the usual model or voice. Offer 2 or 3 priced choices only when the request is genuinely ambiguous, or a named option costs notably more. One yes is enough.

If they ask for more than one, start every job in the same turn, before you wait. Show each finished file as soon as that one is ready, and keep checking the others. A slow video must not hide an image that is already done. If one job fails, say that in one sentence and still show the ones that worked.

- Image: about $0.14 of usage (High holds more, and the unused part comes back). A prompt alone uses the usual picture. To use a picture already in this library, call `pick_reference` with kind image on that turn. If the card is not visible, pass the number as `referenceChoice`. A photo attached in ChatGPT is `photo`. On any other host, including the first message of a new chat, call `save_chat_photo` with kind image on that same turn. The card continues. Do not ask for an id. Do not show an id.
- Video: a prompt alone is Kling 3.0, 3 seconds, 720p, 16:9, silent ($0.62 of usage). Any other option needs `estimate_video_cost`, then `confirmedUsageCents` on `start_video`. To use a picture already in this library, call `pick_reference` with kind video. If the card is not visible, pass `referenceChoice`. A chat photo is the first frame: `photo` on ChatGPT, or `save_chat_photo` with kind video. The card shows the video. Do not show an id.
- Voice: `start_speech` reads the text. A plain request uses Maia. Pass `confirmedUsageCents` from the one-line quote. The same `idempotencyKey` on retry returns the same reading. A long script returns an id. Poll `get_generation_link` with kind `voice`.
- Sound scene: $0.05 of usage, 5 seconds. The first reply is not ready. Show the Check link. That opens the job in the app.

If the text says this key cannot spend usage, say that in one sentence. Do not start a job another way.

Publishing is out of scope.

## When the tools are connected

Call `show_media_gallery` when they want to see the library. claude.ai, Claude Desktop, ChatGPT, and Cursor draw that gallery in the chat. Codex CLI and Claude Code do not. For those, list title, id, type, and status from `structuredContent`, then call `get_generation_link` for one file. The JSON has no file URLs.

Call `list_library_links`, `get_generation_link`, or `get_video_job_link`.

How to answer the person:
Lead with one plain sentence.
Show each file as a clickable link, with its type (Image, Video, Voice, or Sound scene) as the label.
Put the id on the next line.
If a picture appears in the tool result, leave it visible; still show the link and id.
If audio appears in the tool result, leave it playable; still show the link and id.
For a video, the picture is a poster (first frame or thumbnail), not a playable clip. Still show the video link.
If the text says "Not ready", say the file is still being made and do not invent a link.
If the text says "Still copying", say the file is still being saved and to retry in a moment, and do not invent a link.
If the text says the source link has expired, say that and do not invent a link.
If the text says "could not be saved", say that in one sentence and do not invent a link.
If the text says "Could not open", say the clip could not be opened and to try again in a moment, and do not invent a link.
If the text says "Not found", say this account does not have that item.
If the text says "No ready files", say that in one sentence.
If the text has a Check link, show that link so the person can open the job in the app.
If the text says the file link expires in 7 days, show the Check link as the lasting link and say the file link expires in 7 days.
Do not paste the tool text as a code block.
A sound scene uses the label Sound scene.

## When the tools are missing

`npm run dev` must be running on this branch. The server is `http://localhost:3000/api/mcp`.

Mint a key with `node scripts/mint-api-key.mjs <publisher-uuid>`. Put the printed `a47_` line in `~/.cursor/mcp.json`. Do not commit it.

Full steps: [docs/runbooks/mcp-media-links.md](../../../docs/runbooks/mcp-media-links.md).
