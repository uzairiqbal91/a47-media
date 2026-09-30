# Media links

The account is whoever owns the connected key. A publisher id in the question does not switch accounts.

## When they ask to generate

Call `start_image`, `start_video`, or `start_sound_scene` with their prompt. That spends credits on this account.

If they ask for more than one, start every job in the same turn, before you wait. Show each finished file as soon as that one is ready, and keep checking the others. A slow video must not hide an image that is already done. If one job fails, say that in one sentence and still show the ones that worked.

- Image: 1 credit. The start call waits. Show the image as a clickable link as soon as it returns. Do not stop before that link.
- Video: 3 credits, 3 seconds. The first reply is not ready. Keep calling `get_video_job_link` with that id until it says Video ready, then show that link. Do not stop on the first Not ready.
- Sound scene: 1 credit, 5 seconds. The reply has an id and says not ready. Then call `get_sound_scene_link` with that id until it is ready.

If the text says this key cannot spend credits, say that in one sentence. Do not start a job another way.

Publishing is out of scope.

## When the tools are connected

Call `list_library_links`, `get_generation_link`, or `get_video_job_link`.

How to answer the person:
Lead with one plain sentence.
Show each file as a clickable link, with its type (Image, Video, or Voice) as the label.
Put the id on the next line.
If the text says "Not ready", say the file is still being made and do not invent a link.
If the text says "Not found", say this account does not have that item.
If the text says "No ready files", say that in one sentence.
Do not paste the tool text as a code block.
A sound scene uses the label Sound scene.

## When the tools are missing

`npm run dev` must be running on this branch. The server is `http://localhost:3000/api/mcp`.

Mint a key with `node scripts/mint-api-key.mjs <publisher-uuid>`. Put the printed `a47_` line in `~/.cursor/mcp.json`. Do not commit it.

Full steps: [docs/runbooks/mcp-media-links.md](../../../docs/runbooks/mcp-media-links.md).
