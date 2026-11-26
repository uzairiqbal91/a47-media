# Ads MCP: casual and power users

*Last updated: 2026-11-25.*

Ticket: [ENG-1996](https://linear.app/a47-media/issue/ENG-1996).

The connected app reads one block, `ADS_USAGE_GUIDE` in [`src/lib/mcp/public-tools.ts`](../../src/lib/mcp/public-tools.ts):

- The downloadable skill, inside "How to answer" (`a47SkillFile`).
- The public page `/llms.txt` (`llmsTxt` in [`src/lib/mcp/connect.ts`](../../src/lib/mcp/connect.ts)).

Change that block. Do not edit one copy and leave the other.

Connect steps stay in [mcp-media-links.md](mcp-media-links.md). This page is only which ads tool to pick.

Settings → API & MCP downloads the skill. The server tool descriptions still use the short file-display rules in `MCP_REPLY_GUIDE`. They do not repeat this page.

## Casual

They ask in plain language. Pick the usual defaults. Do not ask them to choose a template, a style, a hook, or a workspace. Show the one quote, including the opening line, then start when they say yes. Pass `confirmedUsageCents` from that quote. Nothing is posted.

| They say | Call | Defaults |
|---|---|---|
| "make an ad for my product" | `make_ad` | One Seedance 2.5 ad from a **product link**, 9:16, 15 seconds. Footwear and apparel use reveal. Skincare and beauty use talking head. The page must have a product image. |
| "how much do I have left" | `usage_left` | This account, this week. Free. |
| "resize this" | `resize_ad` | No options: a clip of 10 seconds or less that is not already 1:1 becomes 1:1. A longer clip is sharpened, up to 60.5 seconds. |

## Power user

Show these only when they ask.

| They ask for | Tool | What it does |
|---|---|---|
| A plan | `plan_ad` | Template, style, hook pattern and a short brief. `product` is a name, not a URL. No product link is required. Returns the prompt, the `start_video` arguments and the captions. Starts nothing. The `start_video` arguments carry `negativePrompt`, the shared never list (warped hands, a pack that melts or changes shape, gibberish text and the like). A soft product (a balm, jelly, gel or cream, or any `skincare-beauty` brief) also gets a prompt line saying it spreads on contact instead of staying a solid ball (ENG-2360); `make_ad` sends it too, and `start_video` adds it whenever it gets the plan's `planId`. Seedance has no avoid field, so it goes into the prompt's `Avoid:` line. Staff change the list in `src/lib/ads/ad-never-list.ts`. Free until they confirm an enhance quote. `music` names the background music in a few words: instruments, feel and tempo only. Never name an artist, a band, a song or a well-known track, not even as "in the style of": a named song can get the video refused for copyright. Left out, the brand's saved music is used, then music that fits its brand voice, then the style's own. `plan.music` says which. With `workspaceId` and no `personImage` or `productImage`, the brand's product photo (the one on this person's newest `make_ad` ad for that brand) is planned as `@Image 1`, and `start_video` with the `planId` sends it when no image is attached (ENG-2259). The plan's notes and the start_video quote say so, or say the ad has no product photo. For a faceless brand, pass `cast: "hands only"` or `cast: "none"`: templates with a person, such as `pov` and `versus`, are then planned with only hands or only the product, and nobody speaks (ENG-2284). For a product sold with no pack (a loaf, a plant), pass `packaging: "none"`: the product photo line then asks for its exact shape, surface and colour, not a label or a front-of-pack shot (ENG-2283). Every Reel prompt also asks for the label and logo the right way round, never mirrored, and for nothing to appear, vanish or change between shots (ENG-2364). With `workspaceId`, a Reel lists the brand's never-say answer in its prompt, and a brand with `brand_kits.reel_no_on_screen_text` on gets no captions: its Reels, from `plan_ad` and from Reel automations, burn no on-screen text, though spoken lines stay and on-screen lines quoted in an automation's instruction still win. Staff switch it per brand in the database; there is no screen for it. |
| A brand's ad music | `my_brand` | With `workspaceId`, `adMusic` saves the music its ads use (`make_ad` and `plan_ad`): instruments, feel and tempo, never an artist or a song, up to 200 characters; `"none"` clears it. |
| The menu | `list_ad_templates` | Nine hook patterns, one template per format, and the styles. Free. |
| The quote ref and hooks | `make_ad` | Pass `quoteRef`, `confirmedUsageCents`, and the same `hooks`. Their own line goes in `hooks`. |
| A check | `check_ad` | One library ad: `mediaId`, the id from `make_ad`, `start_video` or `list_library_links` (`adId` only for a `list_ready_posts` draft). The first call quotes. Pass `quoteId` to run it. A brand with no saved rules is skipped. |
| Workspace rules | `list_workspaces`, `my_brand` | Workspaces on this account, and the saved colours, logo, voice and style. With `workspaceId`, `my_brand` reads one brand (made in chat or Mission Control): its approved voice summary and version (`includeVoiceGuide` for the whole guide), any voice draft waiting, colours, fonts, logo and style. Pass `colors`, `fonts` (`heading`, `body`) or `logoUrl` (a PNG, JPEG, WebP or GIF) with it to change those (owner or staff, write connection only). The read also lists the brand photos (newest 12, preview links for an hour, never saved), the count read from its website or social pages, and its style sets. `addReferenceImage` adds one brand photo from exactly one of `url`, `referenceChoice` (from `pick_reference`) or `photoToken` (from `save_chat_photo`), the same as one file dropped on the Brand screen; a photo with lots of text is saved but switched off. No remove from chat. The read also shows the narrator and the reel look with their choices: `narrator` (a stock slug, a cloned voice id, or `house`) and `reelLook` (a ready-made or saved reel look id, or `house`) change them, with the Brand screen's own checks. `carouselStyle` (a set id from `referenceImages.styleSets`, which marks the chosen one) chooses the brand's carousel style set, the same as "Use this style" on the Brand screen (owner or staff). A set with every slide off, or over 20 slides on, is refused before anything is written, and the reply passes on the screen's warnings (no Cover or Ending slide). The read shows `colors` (what designs paint with) and `savedColors` (the five roles as saved, `null` when unset); designs use `accent` before `primary`, and there is no slot for a sixth colour. `list_workspaces` gives each workspace `live` (it can make ads) and `onboarded` (all four Brand Setup parts exist), with `missing` and `needsCheck` naming the parts. |
`make_ad` calls the quote ref `quoteRef`. `check_ad` and `resize_ad` call it `quoteId`.

## After they say yes

- `make_ad` saves each file to the library. Pass the same `idempotencyKey` on retry. When the automatic check is on, `get_generation_link` shows the result. That check is free. The same goes for a `start_video` with a `planId` that is filed under a brand.
- `resize_ad` saves the new file to the library. Pass `quoteId` and `confirmedUsageCents`.
- `usage_left` reads this account only. A publisher id in the question does not switch accounts.

## One brand

Leave `workspace_id` out when this account has one brand. `make_ad` calls that field `workspaceId`. The reply names the workspace it used. `list_workspaces` is free when they need an id.

## Not this guide

Staff only, and not part of the casual or power-user directions: `search_ad_library`, `mode: "reel"` on `plan_ad` and `make_ad`, and the automation tools. Publishing is out of scope. `setup_brand_from_store` is retired (ENG-2145): set a brand's look with `my_brand` and its `workspaceId`, and its voice with `set_up_brand_voice` and a link.

`set_up_brand_voice` is staff only until the brands launch. On a brand made with `add_brand` it asks three questions, and, when no website was saved, which page the Reels should use, drafts, then `approveVersionId` approves. The draft comes back as text and again in `structuredContent.reply`, because some clients show only the structured copy (ENG-2189). Called with only `workspaceId` while a draft is waiting, it shows that draft again with its `versionId`; `my_brand` shows the waiting draft's summary, and its whole guide with `includeVoiceGuide`. On a live brand made in Mission Control (staff only, always) it edits the full guide instead: with only `workspaceId` it returns the guide and its version number; `revisedGuide` with `baseVersionNumber` saves a held draft (writing limits kept, old version kept); `approveVersionId` applies that current draft at once, like "Apply without review" on the Brand screen. Approving a voice from chat starts the writing rules build from it; the Brand screen shows the new rules as "Needs a check" until staff review them.

The names above are the B2C ads tools in `MCP_B2C_TOOL_NAMES` ([`src/lib/mcp/tool-access.ts`](../../src/lib/mcp/tool-access.ts)).

## Check the copy

With the app running, open `http://localhost:3000/llms.txt` and search for `Casual asks`.

Or render both copies:

```bash
npx tsx -e "import { a47SkillFile, ADS_USAGE_GUIDE } from './src/lib/mcp/public-tools.ts'; import { llmsTxt } from './src/lib/mcp/connect.ts'; const skill = a47SkillFile('cursor').body; const page = llmsTxt('http://localhost:3000'); if (!skill.includes(ADS_USAGE_GUIDE) || !page.includes(ADS_USAGE_GUIDE)) process.exit(1); console.log(ADS_USAGE_GUIDE)"
```
