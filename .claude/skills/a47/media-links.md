# Media links

The account is whoever owns the connected key. A publisher id in the question does not switch accounts.

## When they ask to generate

Call `start_image`, `start_video`, or `start_sound_scene` with their prompt. That spends usage on this account.

If they ask for more than one, start every job in the same turn, before you wait. Show each finished file as soon as that one is ready, and keep checking the others. A slow video must not hide an image that is already done. If one job fails, say that in one sentence and still show the ones that worked.

- Image: about $0.14 of usage (High holds more, and the unused part comes back). Before \`start_image\`, open choice cards when the app has them. Cursor uses **AskQuestion**. Claude Code uses **AskUserQuestion**. Codex asks the same options as text. Skip the cards only if they already answered or said to just make it.

Image cards (one after another). Auto is always a choice.

1. Shape: Square (1:1), Portrait (9:16), Landscape (16:9), or Auto.
2. Model: Auto, Seedream 5.0, Seedream 5.0 Pro, GPT Image 2, GPT Image 2.5 Flare, GPT Image 2.5 Sunburst, Nano Banana Flash, or Nano Banana Pro.
3. Quality: Low, Medium, High, or Auto. Quality applies to GPT models.
4. How many: 1 to 4, or Auto.

If they have not said what the picture shows, ask that in one short line first.

Pass answers as \`shape\` (\`1:1\` / \`9:16\` / \`16:9\` / \`auto\`), \`model\` (\`auto\` or the model id), \`quality\` (\`low\` / \`medium\` / \`high\` / \`auto\`), and \`count\` (1–4). A photo to copy is not available from chat yet.
- Video: a prompt alone is Kling 3.0, 3 seconds, 720p, 16:9, silent ($0.62 of usage). Call `list_video_models` for the other models. Call `estimate_video_cost` before any non-default `start_video`, and pass `confirmedUsageCents`. References are `{ id, role }` from this library, never a public URL. The first reply is not ready. Show the Check link. That opens the job in the app.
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
If the text says "Not found", say this account does not have that item.
If the text says "No ready files", say that in one sentence.
If the text has a Check link, show that link so the person can open the job in the app.
Do not paste the tool text as a code block.
A sound scene uses the label Sound scene.

## When the tools are missing

`npm run dev` must be running on this branch. The server is `http://localhost:3000/api/mcp`.

Mint a key with `node scripts/mint-api-key.mjs <publisher-uuid>`. Put the printed `a47_` line in `~/.cursor/mcp.json`. Do not commit it.

Full steps: [docs/runbooks/mcp-media-links.md](../../../docs/runbooks/mcp-media-links.md).
