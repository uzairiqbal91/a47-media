# Personal media links over MCP

*Last updated: 2026-10-19.*

This connection lets Cursor (or any MCP client) look up one person's files, and start an image, a video, or a sound scene on that same account. Starting a file spends usage, counted in dollars. It does not publish.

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

Read tools do not spend usage. Start tools do. They use the same library reads as `/api/v1`.

Hosts should show a tool to the model when `_meta.ui.visibility` is missing or includes `model`. Tools with `visibility: ["app"]` are for the gallery and item views only.

| Tool | You give it | You get back |
|---|---|---|
| `list_library_links` | Optional `type`: `image`, `video`, or `voice`. Optional `limit` from 1 to 10. Default 10. The gallery uses the same `type` filter and shows up to 12. | `Ready files: N`, then each file as a type, a link, and `id:`. Items with no file are skipped. A video still on the provider host is left out. The reply says it is still copying, that the source link expired, or that it could not be saved. No items: `No ready files.` |
| `get_generation_link` | `kind` (`image`, `video`, or `voice`) and the generation `id`. | `Image ready` (or Video, or Voice), the link, and `id:`. A video already copied into storage returns that file, never the provider link. The copy starts when the video completes, on a route that has time to finish the download, and again on the first link request, so a staging deploy does not wait for the reupload cron. A video that is not copied yet is copied first. If the copy is still running or does not finish, the reply says to retry in a moment and includes no provider link. The item status is `copying`. A dead source link says the link expired, the item status is `expired`, and there is no provider link. A copy that already failed, or that is still unfinished after 12 hours, says the video could not be saved and is not downloaded again. If the stored file cannot be opened, the reply says to try again in a moment and the item status is not `ready`. A stored video file link expires in 7 days. The Check link is the lasting link. A captioned ad returns that stored file. If captions are still being added, or could not be added, the reply says so and includes the stored file, or says to retry when that file is not stored yet. `Not ready` when that row has no file. `Not found` when this account has no such item. |
| `get_video_job_link` | A video generation `id` (`ai_video_generations.id`). | `Video ready`, the link, and `id:`. If the copy is still running or does not finish, the reply says to retry in a moment and the item status is `copying`. A dead source link says the link expired and the item status is `expired`. A copy that already failed, or that is still unfinished after 12 hours, says the video could not be saved and is not downloaded again. If the stored file cannot be opened, the reply says to try again in a moment. A stored video file link expires in 7 days. The Check link is the lasting link. A captioned ad returns that stored file, or the stored original with a caption note. Otherwise `Not ready` or `Not found`. |

`show_media_gallery` uses the same library read. Optional `type` (`image`, `video`, or `voice`), `limit` from 1 to 12, and `cursor`. The text is the same ready-file list as `list_library_links`. `structuredContent` has ids, types, titles, status, and dates, and no file URLs. It can include rows that are not ready yet. claude.ai, Claude Desktop, ChatGPT, and Cursor draw the gallery when the host sends UI initialize and the tool result. Codex CLI and Claude Code list title, id, type, and status from `structuredContent`.

`start_image`, `start_video`, `start_speech`, `start_sound_scene`, `get_generation_link`, `get_video_job_link`, and `get_sound_scene_link` also open one file in the chat on hosts that draw MCP Apps. The view shows Processing while the job runs, then the image, video, or audio. Codex CLI and Claude Code do not draw that view. They still get the text, the link, and, for a finished image, the picture in the tool result. Those six tools do not send `structuredContent`.

Each tool description also tells the calling agent how to show that text: one plain sentence, a clickable link with the type as the label, and the id on the next line. Studio files are returned as a signed link that opens.

In a new chat, type `/a47-generate` and then the ask, for example `/a47-generate list my newest images`. That loads the downloadable `a47-generate` skill, which routes media asks to the same reply rules. The tools still work if the skill is not loaded.

`Not found` also covers a bad id and a row that belongs to someone else. Voice files live in storage. A voice lookup signs that path when `audio_url` is empty.

## Starting a file

These tools spend usage on the key's account. The key needs scope `media:write` as well as `media:read`. A `media:read` token can still look files up, including `list_video_models`, `estimate_video_cost`, `list_voices`, `list_ad_templates` and `plan_ad` (without `confirmedUsageCents`; confirming its Enhance quote spends usage). Calling a spend tool without `media:write` returns HTTP 403 and `WWW-Authenticate: Bearer error="insufficient_scope", scope="media:read media:write"` so the client can ask for create access again. The consent screen offers "View and create media (uses usage)", on when the client asked for write.

Prices below are the current usage-dollar lines from `src/lib/usage/prices.ts`. A prompt-only video stays on the historical default.

| Tool | You give it | You get back |
|---|---|---|
| `list_video_models` | Nothing. | The v1 models (Seedance 2.5, Kling 3.0, Kling 3.0 Turbo, Kling 3.0 Omni, Gemini Omni Flash, Wan 3.0 T2V, HappyHorse 1.1 T2V, MiniMax H3 Max) with durations, shapes, resolutions, audio, and reference roles. Free. A plain video request does not need this list. |
| `list_ad_templates` | Optional `goal` (`awareness`, `sales`, `leads`), `category` (`skincare-beauty`, `food-drink`, `fashion-footwear`, `any`), `audience` (`cold`, `warm`), `needs` (`show-texture`, `show-result`, `explain-it`, `look-good`). | The nine hook patterns H1–H9 (`src/lib/ads/ad-hooks.ts`; H9 is guidance only), the ad templates (one per format, named as the ENG-1829 detector labels them) and the styles they run in, from `src/lib/ads/`, with tag set A on each. A category filter also returns the `any` entries. Hook emotions follow HubSpot Media's Viral Marketing Vault (`02_Research/HubSpot-Viral-Marketing-Vault_v1_2026-11-04.md` in Fish's folder; reference only, not copy). 9:16, 15 s by default, 6 to 20 s, talking head and presenter to 30 s, Seedance 2.5. Slideshow is still photographs. Image is one still through start_image. Each template names the ad it is modelled on (`02_Research/Ad-Formats_Research_v1_2026-11-03.md` in Fish's folder). Free. |
| `plan_ad` | Staff only: optional `mode: "reel"` (ENG-2037) plans an organic Reel instead, 15 to 20 s: hook 0–2 s, promise, rehook, payoff, a `send` line and a last shot that loops to the first, with optional `promise`, `rehook` and `send` lines and no offer, CTA or `shots`. A B2C caller asking for it is refused before anything is planned. `template`, `product`, `goal` (`awareness`, `sales`, `leads`: sets the default CTA, Learn more / Shop now / Sign up now, and `suggestedHookPatterns`). Optional `claim` (word for word from the brief; it is the hook caption for every hook pattern, including when `hookPattern` is unset, and hook is then left out of `missing`). A problem the brief does not give is left off the captions and the prompt. `styleSetId` (the brand's reel style set for the captions; when omitted, MCP fills it from `loadPersonalBrand` when this account has a chosen style), `style`, `problem`, `hook`, `offer`, `cta`, `person`, `durationSec`, `hookPattern` (`H1`–`H9`: swaps the opening shot and hook caption; `H2` captions the offer over the hook; `H4` needs someone on camera), `personImage`, `productImage`, `shots` (a competitor ad's measured shots from the ENG-1881 recipe: `startSec`, `endSec`, `action`, `camera`, optional `onScreen` and `image` `person`/`product`; fitted to `durationSec` in proportion. The first shot needs on-screen text, a shot in 0–3 s shows the product or result, the last shot shows the product, and no camera, action or on-screen text has a number, price, rating or proof word. The offer and the claim may only arrive through `{offer}` and `{claim}`. Otherwise the template's beats are used and `notes` says why), `enhance` (on by default; `false` skips it and returns the plain plan with no quote and no charge. It runs the prompt once through the Seedance 2.5 enhancer with the caller's brand look from their personal workspace, `loadAdReviewBrand`, counted against the Enhance button's per-user limits), `quoteId` (from the Enhance quote; pass it back with `confirmedUsageCents`. The same `quoteId` again returns the first result and does not charge again), `confirmedUsageCents` (the Enhance quote; ENG-1945), `workspaceId` (ENG-1988: a brand workspace the caller owns, or any for staff. An allowlisted reviewer is refused before the quote, with no charge. Enhance then uses that workspace’s brand look and its visual lessons. A thrown or failed lesson read enhances without lessons and does not refund the hold. `lessonIds` lists the lessons in the returned prompt). | The prompt, the exact `start_video` arguments, the beats, the captions to burn in after, their style (`hookCaptionStyle` for the hook) and placement (upper third for hands or a product, inside the top 14% and bottom 35% safe area; lower third when a person is on camera, about 70% down the frame so the box stays off the face and clear of the bottom UI). A talking template (talking head, presenter, reaction, problem, versus) writes a distinct line on each beat. It aims for about 90% of the length and, when the brief is too thin to do that without repeating, stops at natural speech covering at least 75%. It does not repeat a sentence, say the product name more than twice, or speak the pack label. The video prompt tells them to speak with no pauses. Phone-ugc burns those captions one word at a time. When a transcription has word times the burn follows those times; otherwise it keeps the planned beats. The caption words stay the plan's words. Under 10 s it is a cut-down: hook, product beat, then offer with the CTA. `missing` lists brief fields that got a stand-in. With `shots`, `timing` says whether they were used and the fitted average shot length; under 1.5 s the prompt asks for quick jump cuts. Sound is always on (`generateAudio: true`, model stays `seedance-2-5`). A spoken template asks for the voice in front of soft instrumental music. A wordless template asks for instrumental music, room tone and one hook sound effect, and no speech. The model is never Kling, so the audio flag does not change the quote. With enhance on, `enhanced` holds the reworded `prompt`, its `source` (`enhancer`, or `plan` when a timeline time, `@Image` reference, spoken line, the sound line, the no-text line or the claim line was lost or changed, or a number, a claim word or speech was added: a quoted line, a voiceover or a narrator; the rewrite must keep exactly the plan's spoken lines; `lost` says which), the `brandLook` it was given and `usage` (`quotedCents`, `chargedCents`, `note`). `prompt` stays the plan's own. **Charged like the dashboard Enhance button**: without `confirmedUsageCents` it only quotes the hold (`VIDEO_ENHANCE_CREDIT_COST`, 27¢), stores `plan_ad_enhance_quotes` (migration `20261111_03_plan_ad_enhance_quotes.sql`), and charges nothing; a matching amount plus that `quoteId` claims the row, holds it with `deduct_credits`, enhances, and settles down to the exact cost (`settleExactCost`); a repeat of a finished `quoteId` returns the stored result and does not charge again; a failed rewrite or a lost lock refunds the whole hold (`refundVideoEnhanceCredit`); a wrong amount is refused; a hold whose outcome is unknown raises a `refund_failure` ops alert and is never refunded automatically. Staff pay too (on the ledger, not decremented). A `media:read` key can get the quote; confirming needs `media:write`. The plan itself is free and starts nothing. |
| `make_ad` | Staff only: optional `mode: "reel"` (ENG-2037) makes a 15 to 20 s Reel (15 by default) from that plan, with no offer or shop line, captions ending on the send line, and its own retry key; the quote says "This Reel would use". A B2C caller asking for it is refused before the link is read. `productUrl`. Optional `template` and `style` (the same names as `plan_ad`, such as `reveal` and `bold-motion`), `count` (1 or 3; anything else asks), `durationSec` (6 to 30), `confirmedUsageCents`, `idempotencyKey`. | One Seedance 2.5 ad, 9:16, 15 seconds, unless they pick three or a length. When template and style are left out, footwear and apparel use reveal and bold-motion, and skincare and beauty use talking head. Reads that page's product name, category and product image (browser fetch of og:title, og:image and JSON-LD, then the existing scrape reader, then Jina). Category comes from those words: serum and face oil are skincare, a food essence such as vanilla essence is not, and the shop host alone is not beauty. An http product image becomes https only when a HEAD of that https address returns 2xx or 3xx. A page with no product image is refused before the quote. The quote names the product, the image and the template. Plans through `plan_ad`, and quotes the whole set once. The Seedance call uses that page's product image as a reference. Two calls do not share a reference or product text. Pass the quoted `confirmedUsageCents` to start. Each ad is charged its own share, and the shares add up to that quote. Rows land in the caller's `ai_video_generations` library. The plan's on-screen captions are saved on the row and burned in after the file is in storage. A burn that stops is marked failed and is not tried again. The link stays the stored original and says captions could not be added. The reupload cron does not ship ffmpeg, so `/api/internal/ad-captions` burns them with the staged binary. That build has no drawtext filter, so the lines are burned with libass. A binary that has drawtext uses that filter instead. Nothing is posted. A brand kit, when one exists, supplies colours, an approved claim, and the default reel style. A job that never starts can be refunded by the video route. A job that has started is not refunded. When `AD_AUTO_CHECK_ENABLED` is `check` or `remake`, each started ad (not a Reel) gets an `ad_auto_checks` row (ENG-2049, migration `20261113_01_ad_auto_checks.sql`); the reply then says it is checked automatically at no charge. A missing table is logged and the ad still starts. Needs `media:write`. |
| `my_brand` | Nothing, to read. Optional `colors` (`primary`, `secondary`, `accent`, `background`, `text` as `#RRGGBB`), `logoUrl` (http or https), `voice` (the written guidelines, up to 5000 characters). | This account's colours, logo, fonts, voice and chosen style. A field you leave out stays as it is. Free. On the B2C allowlist (`MCP_B2C_TOOL_NAMES`), so B2C and staff can call it. It is not in `MCP_TOOL_ACCESS`. Does not set the brand up from a store link. |
| `usage_left` | Nothing. A publisher id in the arguments is ignored. | This account's usage for the current week, from a plain read of `credits` and `usage_allowances` (the same cents `usage_remaining` reports, and the balance `make_ad` and `check_ad` spend). A missing row or an ended week is calculated in the reply: full allowance and the next reset, stored plan unchanged. Nothing is inserted or updated. One sentence, then `usedCents`, `leftCents`, `period: week`, plus the weekly limit, extra usage, reset time and plan. Free. On `MCP_B2C_TOOL_NAMES`, so B2C and staff can call it. It is not in `MCP_TOOL_ACCESS`. Needs `media:read` only. |
| `setup_brand_from_store` | `storeUrl` (one http or https store link). | Staff only (`setup_brand_from_store` in `MCP_TOOL_ACCESS`). Saves that page's colours, logo and fonts onto the caller's own brand. A B2C call is refused before the page is fetched. |
| `check_ad` | B2C and staff (ENG-2049, on `MCP_B2C_TOOL_NAMES`). One of `adId` (a video saved on a workspace this account can open) or `mediaId` (one `ai_video_generations` row owned by this account). Optional `platform`: `tiktok` (the default), `reels`, `shorts`, `meta_feed`. The first call returns `quoteId`. Pass that `quoteId` back to run the check. | The reply leads with one sentence, pass or fail, then a short fix for each miss, then the same JSON. Pass or fail covers brand, hook, offer, call to action, length, captions, payoff, audio quality and visual quality (ENG-2015; the JSON carries `version`). Visual quality looks for AI-video mistakes (hands or objects that break physics, things that appear, vanish or change between frames, extra fingers, garbled text in the picture); the model gets the whole video plus close-together frames (4 a second, in pictures of 8) in the same call, because on its own it looks at about one frame a second. The brand is the workspace the ad was made for: the clip's own workspace, else the workspace an `ad_test_videos` row names for it, else the person's personal workspace; each only when `resolveWorkspaceActor` admits this person. A brand with no saved rules is `status: skipped` and is left out of the overall verdict. Each miss has one short `fix`, and `at` (a second or shot) when the model gives one. A warning is `status: warn` with `pass: true` and its text in `warning`: it never fails the ad. Audio quality warns, and fails only when a voice cannot be understood. Payoff warns for now (Ken, 11 Nov); one constant, `PAYOFF_FAILS`, makes it fail. Visual quality warns too; `VISUAL_FAILS` makes it fail. A call with no `quoteId` quotes and checks nothing. A repeat of a finished `quoteId` returns the first result and does not charge again. A failed charge, download, or check puts that quote back, so the same `quoteId` can be retried until it expires. The charge id is fixed per quote and attempt (`checkAdChargeId`), never random. A charge that throws or errors is looked up by that id in `credit_transactions` before anything is decided: found means it is this check's hold, not found means nothing was charged, and an unreadable ledger is unknown (ops alert `check_ad_unknown_charge`, no refund). A retry of the same quote reuses an id that was charged and never given back, so it is never charged twice. A check that does not finish after a real charge gives back what is left of the hold once through `refund_usage_difference`, keyed `<charge id>:returned`; the next retry then moves on to the next id (at most 5 per quote). Only that give-back closes an id. If the give-back fails, the quote is not stored as done (not even for an unreadable video): it goes back to quoted, so a retry reuses the same hold and tries the give-back again. A check that settled (kept its cost) but died before its result was stored is not closed by the settle: a retry reuses that hold and is not settled or charged again, so the person pays for one check. A missing, mismatched, or still-running `quoteId` is refused. An expired `quoteId` is refused in every state. A file path outside this account is refused. Someone else's id is `Not found`, for B2C and staff alike. |
| `resize_ad` | `mediaId` (the `ai_video_generations` id from `make_ad`). Optional `aspectRatio` (`9:16`, `1:1`, `16:9`, `4:5`) and `upscale` (true sharpens to 1080p). The first call returns `quoteId` and `confirmedUsageCents`. Pass both to start. | Reframes with Luma Ray 3.2 (`quoteReframe` / `startReframe`, 720p) and/or upscales with Topaz (`quoteUpscale` / `startUpscale`, 1080p). An explicit shape reframes a clip of up to 10 seconds. With no options, a clip of 10 seconds or less that is not already 1:1 becomes 1:1. A longer clip, or one that is already 1:1, is an upscale. Upscale takes clips up to 60.5 seconds. The length is the server probe of the file, not the stored `duration_sec`. A 720p reframe is `ceil(seconds) × $0.12 × 225` with no tax: 9.00 seconds is 243 cents, and more than 9 seconds up to 10 is 270 cents. The quote is one row in `resize_ad_quotes` (migration `20261108_01_resize_ad_quotes.sql`, applied on staging, production still pending approval). A confirm claims that row, then the existing service charges. A higher fresh price is shown again and is not charged. A refund that does not land is said so, and that quote is not offered again. An unknown submit stays pending until the reconciler sees the vendor running it, or, after 15 minutes with no request id or a 404, refunds it once and marks it failed. While that refund is still landing, the reply says the charge is being returned. A later read stays an error that the charge is still there only when the refund call itself failed. A later call reads the job, so a failed refunded job is not still "Started". The new file lands in this account's library when the job finishes. Nothing is posted. A clip that only exists on a provider link is copied into storage during the quote, then priced. A missing or dead link is named. Someone else's id, or a workspace this account cannot open, is `Not found`. A path with `.`, `..`, `\\` or a `%` trick is an error and is not copied. B2C and staff can call it. Needs `media:write`. |
| `estimate_video_cost` | The same arguments as `start_video`. | One line with the dollar amount and `confirmedUsageCents`. A bad combination is an error. Free. |
| `start_image` | A prompt. Optional shape, model, quality, count, `references: [{ id }]`, `photo`, and idempotencyKey. | A prompt alone uses the usual picture. References are library image ids, never a URL. On ChatGPT, `photo` is the attached file and becomes one more reference. Other hosts call `save_chat_photo`. Waits. The default holds about $0.14 of usage (High quality holds up to about $1.02; unused usage comes back), then the link. The same `idempotencyKey` returns the same image and does not charge again. |
| `start_video` | A prompt. Optional model, duration, ratio, resolution, generateAudio, negativePrompt, references `[{ id, role }]`, `photo`, confirmedUsageCents, idempotencyKey. | A prompt alone uses $0.62 of usage and starts Kling 3.0, 3 seconds, 720p, 16:9, silent. Any other option needs `confirmedUsageCents` from `estimate_video_cost` or nothing is charged. On ChatGPT, `photo` is the first frame. Other hosts use `save_chat_photo`, then `latest_chat_photo`. The tool text always includes the generation id and a Check link (`/dashboard/library?item={id}`), including on hosts that do not draw the card. The same `idempotencyKey` returns the same generation and does not charge again. A retry says what that job is doing ("already started", "already done", or "failed") and "No new charge", never "This used", and still includes the id and Check link. Poll `get_video_job_link`. |
| `save_chat_photo` | Nothing. | Opens the upload card (`ui://a47/chat-photo/v1.html`). The reply also has a short-lived fallback link for hosts that cannot draw the card. Free. No charge until a generation starts. |
| `latest_chat_photo` | The token from `save_chat_photo`. | That drop only. Never another library image. Free. |
| `pick_reference` | A prompt and kind `video` or `image`. | Opens the same card with recent library pictures. They tap one or drop a new photo, then Generate. Hosts that cannot draw the card get a numbered list of names. Pass that number as `referenceChoice`. Free until Generate. |
| `list_voices` | Nothing. | Stock voices for `ilmu-tts-v2` and `qwen3-tts-flash`. Free. A plain reading does not need this list. |
| `start_speech` | `text`. Optional model, voiceId, confirmedUsageCents, idempotencyKey. | A plain request uses Maia. One line quotes the price. Pass `confirmedUsageCents` to spend. The same `idempotencyKey` returns the same reading and does not charge again. A long script (over 280 characters) is checked and charged before the reply, so "Not enough usage left" or the three-at-once limit shows up straight away; only the reading itself runs after the reply. It returns an id. Poll `get_generation_link`. |
| `start_sound_scene` | A prompt. Optional `idempotencyKey`. | Uses $0.05 of usage and starts a 5-second sound scene. The same `idempotencyKey` returns the same scene and does not charge again. Without a key, every call is a new scene. Poll `get_sound_scene_link`. |
| `get_sound_scene_link` | The sound scene id. | `Sound scene ready` and the link, or `Not ready`. |

**Two layers of look.** An ad style (`src/lib/ads/ad-styles.ts`) is the footage: camera, light, setting. The captions take the brand's reel style set (`src/lib/brand/reel-style-looks.ts`, kind `reel`): font, colours, layout, all inside `REEL_SAFE_RECT`. The planner passes `styleSetId` through for the burn-in step ([ENG-1882](https://linear.app/a47-media/issue/ENG-1882)) and the AI check. On MCP, a missing `styleSetId` is filled from the caller's brand (`loadPersonalBrand`) before that. Ad tools read the brand through that one function.

**No invented claims.** Every claim, number, price, review line and comparison in an ad comes from the client's brief or product page, or it is left out (`AD_CLAIM_RULE` in `src/lib/ads/plan-ad.ts`). The planner's own lines state no fact about the product. A claim from the brief is the hook caption for every hook pattern (`briefCaption` in `src/lib/ads/plan-ad.ts`), and hook is then left out of `missing`. H5 Bold claim is the opening built for that line. A problem the brief does not give is left off the captions and the prompt, not filled with a stand-in. A result sentence that needs that problem is dropped. Burned captions are `adPlanCaptions` in `src/lib/ads/plan-ad.ts`: the plan's on-screen lines and timings, word for word, for an ad and for a Reel. The product name beside the label rule has quotes, parentheses and control characters removed, and a line break becomes a space. When the page states the pack text, the prompt asks for those exact words and a front-of-pack shot with no extra writing. A page brief's spoken lines are not captions. The burn look is `AD_CAPTION_BURN_STYLE` in `src/lib/ads/burn-ad-captions.ts`: a black box, upper third unless a person is on camera, then the lower third about 70% down the frame. A word-by-word style burns one word at a time. Every prompt tells Seedance to say nothing beyond the written lines, and to keep the product label and packaging text exactly as in the reference image.

`media_generation_requests.idempotency_key` is unique per publisher, kind, and key (`supabase/migrations/20261030_01_media_request_idempotency_kind.sql`, ENG-1781, which replaces the staging-only `20261020_mcp_video_idempotency.sql` index). Images and videos claim the key and the per-person caps in one call, `claim_media_generation_request`, before any usage is taken. A second call with a claimed key whose generations do not exist yet answers 409 `already_starting`. Do not apply the migration on production until Andre has approved that billing-adjacent change.

## Chat photos

Claude does not pass a file attached in chat into MCP tool arguments. The connector supports tool calls, and an attachment stays with the host vision path. ChatGPT does pass a file, but only as a top-level argument listed in `_meta["openai/fileParams"]`. Nested fields are dropped. The file object is `download_url`, `file_id`, `mime_type`, and `file_name`.

So ChatGPT uses `photo` on `start_video` (first frame) and `start_image` (one more reference). `estimate_video_cost` accepts `photo` for the quote and does not download it. Every other host, including Claude, gets `save_chat_photo` on the same turn, including when the photo is the first message. That call mints a per-drop token and opens an MCP App card. The person drops the photo once. The card uploads through a signed URL that expires in 10 minutes, images only (JPEG, PNG, WebP), 10 MB max, scoped to that token and the signed-in publisher. `latest_chat_photo` and `photoToken` on `start_video` or `start_image` resolve only the photo saved for that token. They never use the newest library image. After the upload, the card starts the generation with `callServerTool`, then calls `updateModelContext` and `sendMessage`. Claude may ignore `sendMessage` (the spec allows the host to ask for consent, and a context update does not start a turn). The generation does not wait for that message. The video card shows progress and then the clip. Replies do not include an id. Hosts that cannot draw the card get the same token on a plain link. Nothing is charged until `start_video` or `start_image` runs. The saved row is an image library item (`source` `mcp-chat-photo`) and shows in the gallery.

A host file is fetched only from `download_url`, over HTTPS, with private addresses blocked, and only after the type and size checks.

When the person wants a video or image from a picture already in the library, the model calls `pick_reference` with the prompt and kind. That opens the same card. The card lists this publisher's recent completed images (`media:read`, 12 at a time, More for the next page) and keeps the drop zone. A tap or a drop shows the prompt, the usual settings (Kling 3.0, 3 seconds, 16:9 for video), and the price from `estimate_video_cost`. Generate calls `start_video` or `start_image`, then the card shows progress and the file. It then calls `updateModelContext` and `sendMessage`. Claude may ignore `sendMessage`. The generation does not wait for it. Hosts that cannot draw the card get a numbered list of names. The model passes that number as `referenceChoice` on the estimate and the start. The server maps the number. The reply does not include an id. A dropped photo in that card still uses the signed upload, and Generate is the step that spends. `save_chat_photo` still starts on its own after a drop.

Sources: [Claude MCP connector](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector), [MCP Apps on Claude](https://claude.com/docs/connectors/building/mcp-apps/getting-started), [ChatGPT Apps SDK file params](https://developers.openai.com/apps-sdk/llms-full.txt), [plugin reference](https://developers.openai.com/plugins/reference), [SEP-1865](https://modelcontextprotocol.io/seps/1865-mcp-apps-interactive-user-interfaces-for-mcp), [MCP Apps spec](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx).

## The automatic ad check (ENG-2049)

When it is switched on, every ad `make_ad` starts (not a Reel) is checked automatically. A47 pays; the person is not charged.

**Off by default (Ken, 13 Nov).** The env setting `AD_AUTO_CHECK_ENABLED` decides:

| Value | What happens |
|---|---|
| unset, or anything else | Off. `make_ad` adds no row and its reply promises no check. The job returns at once. Nothing is read, checked or spent. |
| `check` | Every ad is checked. A failed staff-brand ad is flagged for a person, never remade. |
| `remake` | Every ad is checked, and a failed staff-brand ad is remade (rules below). |

To turn it on for staging: in Vercel, project settings, Environment Variables, add `AD_AUTO_CHECK_ENABLED` = `check` (or `remake`) for the Preview environment on the `staging` branch, then redeploy staging. Apply `supabase/migrations/20261113_01_ad_auto_checks.sql` on staging first. Production stays off until someone sets it there, after its migration.

The spend cap is USD 20 of usage per ad (`AUTO_REMAKE_SPEND_CAP_CENTS = 2000`, Ken, 13 Nov; Andre to confirm). A 15-second remake is about $5 of usage at 720p, so both remakes fit; at 1080p (about $12.60) one fits, then the ad is flagged.

- `make_ad` adds one `ad_auto_checks` row per ad. The job `/api/internal/ad-auto-check` (cron, every minute, `CRON_SECRET`) picks up to 2 due rows, claims each with a token (the ENG-1993 pattern), and checks the file once it is stored and its captions are done (burned, or failed and left off). The check is `reviewStoredAd` in `src/lib/mcp/check-ad.ts`: the same brand and checks as `check_ad`, with no quote and no charge. The model spend still goes on the brand workspace's ledger.
- The result is saved on the row and shown by `get_generation_link` for the ad, its remakes, and any `resize_ad` copy (found through `parent_video_id`; carried over, never checked or charged again).
- A customer's failed ad is delivered with the result and one fix for each miss. It is never remade.
- A staff brand's failed ad (owner `is_staff`) is remade, at most 2 times. The fix is written into the video prompt first and the remake row (`ad_auto_check_remakes`) is saved before the video starts, keyed `ad-auto-remake.<ad id>.<attempt>`, so a resent start replays. Each remake goes through the whole check, and any fail counts toward the same 2. Only a fail starts a remake, never a warning. A captions fail is flagged for a person: the caption re-render needs ENG-2007.
- The database refuses a 3rd remake (`attempt` 1 or 2, primary key on ad + attempt, `remakes` 0..2) and more than 2000 usage cents of A47 spend per ad (`spent_cents`). A remake can never get its own row (trigger), so it never starts its own loop.
- A check that errors (download, model, network) is unknown: retried after 5 minutes, flagged after 3 tries. It never starts a remake. A remake that does not start, or may have started, is flagged, never retried blindly.
- Every flag writes `flag_reason`, keeps every result in `results`, and raises an `ad_auto_check_flagged` ops alert.
- A write the database refuses (any limit above, or no answer) flags the ad, raises the alert and keeps the claim, so the job does not pick it up again every minute, and nothing more is checked, started or spent.
- Every reader works while the tables are missing (production gets the code first): `make_ad` logs and still starts the ad, the job answers idle, `get_generation_link` shows no line.

## Staff automations

These eight tools are staff only. A B2C account does not see them and a call is refused. Each one takes `workspace_id`. The person must own that workspace or be A47 staff. Nothing here publishes.

| Tool | You give it | You get back |
|---|---|---|
| `list_automations` | `workspace_id`. | Each automation's id, name, status, schedule, last run and run count. |
| `get_automation` | `workspace_id`, `automation_id`. | Those same fields for one automation. |
| `create_automation` | `workspace_id` and `instruction` (required, 10,000 characters max). Optional `name`, `schedule_type` (`hourly`, `daily`, `weekly`), `schedule_time`, `schedule_days` (0 is Sunday), `timezone`, `evergreen_beat`, `status` (`active` or `paused`). | The new row's id, name, status, schedule, last run and run count. Defaults match the website dialog: name "Untitled automation", daily at 09:00, evergreen off, weekdays when the schedule is weekly. Timezone uses the value you pass, then the workspace routine timezone, then the workspace owner's timezone, then UTC. When UTC is the fallback, the reply says `Timezone UTC was used.` A workspace can hold 10 automations. Pass `status: "paused"` to create one that does not run. |
| `update_automation` | `workspace_id`, `automation_id`, and only the fields to change. | The same summary. |
| `set_automation_status` | `workspace_id`, `automation_id`, `status` (`active` or `paused`). | The same summary. Turning it on needs an instruction. An archived workspace stays paused. |
| `delete_automation` | `workspace_id`, `automation_id`, `confirm: true`. | `{ deleted: true, id }`. Without `confirm: true`, nothing is deleted. |
| `run_automation` | `workspace_id`, `automation_id`, `confirm_spend: true`. Optional `run_on_a47` after the client is out of usage. | Without `confirm_spend: true`, one line: this uses workspace usage, the same as a chat turn, and a yes is required. Nothing starts. With it, `{ started: true, task_id }`. A second run within 2 minutes is refused. Out of usage returns the same choice as the website. Needs `media:write` only once `confirm_spend` is true. |
| `get_automation_result` | `workspace_id`, `automation_id`. | Last run, task status, error code and draft id. |

The website routes (`/api/automations`) call the same module, `src/lib/automation/manage.ts`. A run stores the automation id on the agent task when it starts. The notification bell is written once, when that task reaches completed or failed (`src/lib/automation/finish-notify.ts`). A queued start does not ring the bell.

### Drive the automation cron on staging

Vercel runs crons on production only. Do not change the Vercel cron settings to point them at staging. From this repo, with `CRON_SECRET` in `.env.local`:

```bash
npx tsx scripts/drive-preview-crons.ts https://stg.a47media.com --only /api/cron/automation
```

The script sends that secret as the bearer. Do not print it. One call ticks `GET /api/cron/automation`. Add `--watch` to tick every 60 seconds. This does not start a paid run by itself: it only claims automations that are already due.

## What it does not do

[ENG-745](https://linear.app/a47-media/issue/ENG-745/mcp-add-the-mcp-server) is the larger goal: one tool per live `/api/v1` route.

Still only on `/api/v1`, not on this MCP server:

- Music, credits balance, publishing, review, workspaces, and the feed. Voice readings are `list_voices` and `start_speech` (stock voices only).
