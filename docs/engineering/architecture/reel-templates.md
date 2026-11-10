# Reel templates

A reel template decides how a brand's reels look: which screens a reel uses (an opening title, a name card, the main video screen, photo pages, an end card), where every piece sits on each, the subtitle spot and look, the pace, and how footage shot landscape fits the tall frame. Templates are an A47-team feature (Brand Setup › Styles › New style set › Reel). Introduced by ENG-1850 (steps ENG-1851 to ENG-1858).

## What a template is

A template is a reel `VideoKit` (`src/lib/clip-reel/video-kit.ts`) that carries any of the optional template parts:

- `pages.reel_title`, `reel_name_card`, `reel_photo`, `reel_two_up`, `reel_end`: the extra screens. `pages.reel` stays the main screen.
- `sequence`: title, name card and end card seconds, whether subtitles show over the openers, and `madeByUs` (screens built because the example never showed them).
- `wideFit`: `crop_follow` | `boxed_blur` | `boxed_page` | `headline_card`.
- `subtitles.position`, `media.treatment: 'black_and_white'`, and the text spots `handle`, `source_credit`, `speaker_name`, `speaker_role`.

`isTemplateKit(kit)` is true when a reel kit has a `sequence` or a `wideFit`. Every older kit parses and draws exactly as before; none of these fields has a default that changes an existing row.

Identity never comes from an example: colours are brand roles (`accent`, `ground`, `ink`), with plain white or black only where it is layout (words over footage). Another outlet's logo, sponsor or show name is never copied (`reel-template-kit.ts`).

## Where templates come from

- **Ready-made**: six templates in code, `src/lib/clip-reel/reel-template-presets.ts`, checked against the schema at load.
- **Made from one example reel** (the reel round, `src/lib/brand/reel-style-round.ts`): the reel reader (`reel-template-reader.ts`) cuts shots locally, has the video model name and time each kind of screen, measures every screen on a sharp still, and settles subtitle boxes and page colours from pixels. `kitFromTemplateRead` turns the read into look A; looks B (landscape clips fitted the other way) and C (framed on the page colour) change one thing each. Samples render on the brand's kept clip, or stock footage from the app's own `/landing/` files when it has none. A typed note edits a look into version 2 or 3.
- **Copied from one link by the brand** (Styles › Learn a look › reels, ENG-2018): the same reader and `kitFromTemplateRead`, run in the durable `learnReelLookWorkflow` (`src/workflows/learn-reel-look.ts`) because a read can take 15 minutes. No samples, no charge (the reads go to the cost ledger as `video_style_learn`); the style waits for the person's check (origin `learned`). It takes exactly one reel: several reels are never blended, since examples that disagree average into a look none of them has. Video carousels still learn from 2 to 6 posts (`learnVideoKitFromLinks`), and a chat reference still uses the one-frame reader.
- **Shared gallery**: a kept look is saved in `reel_templates` (staff-only table, RLS on, revoked from client roles) and is usable by every brand.

## How a brand uses one

`useTemplateForBrand` copies the template's kit into `brand_reel_styles` (origin `template`, `template_ref = template:<preset id | uuid>`), with topic tags and, when asked, as the brand's reel default. From there it is an ordinary video style: `resolveVideoKit`, the story matcher (ENG-1547) and Brand Setup read it as they read every other style. A later change to a ready-made template in code does not reach brands that already copied it.

## How reels are drawn

`renderKitReelSequence` (`kit-reel-sequence.ts`) draws a template reel: it plans the sections (title, name card only when the speaker is known, main page, photo pages, end card; openers never take more than 40% of the footage or leave the main page under 2 s), fits landscape footage (`fitWideFootage`, subject tracking through Power Studio Reframe's tracker in `clip-subject-track.ts`), draws each footage section with `renderKitVideoPage`, holds still parts for the end card or a plain title card, makes ONE sound pass over all the footage (a section's own fade would dip speech at every join), and joins the parts without re-encoding.

It is used by every kind of reel when the brand's kit is a template (ENG-1856):

| Reel | Path |
|---|---|
| Morning reels | `prepare-reel.ts` `renderKitReel` |
| Plain chat reels | `prepare-reel.ts` `chatTemplateKit` (the named template, else the brand's default; other brands keep the reel look) |
| Styled chat and highlight reels | `styled-video-maker.ts` (each clip's words heard first, joined) |
| Trailers | the page path with their own music pass; the template's end card closes them |
| Photo-only reels | `slideshow.ts` draws photos on the template's photo page |

## A different layout for part of a reel

A reviewer (the Today card's "Edit video" panel, "Layout part way") or the operator in chat (`make_reel`'s `layout_parts`) can show stretches of a template reel another way: `full` (the clip full screen), `framed` (on the page colour), `boxed` (full width) or `headline_card` (ENG-1858). The parts, their checks and the labels are in `reel-layout-parts.ts`; `applyPartLayouts` splits the main page at them and `partLayoutPage` draws each. Times are seconds of the finished reel; the title, name card and end card are never changed. The parts are kept on `editorial_reels.layout_parts`, so a later headline or trim change draws them again; a new clip starts without them, and a style that is not a template drops them. The tool registry keeps its own copy of the layout names (it may not import the reel library); a test holds the two together.

## Rules that must hold

- A late part with under 5 s left stops as a timeout (so the reel is made again), never runs with no limit; a subject look is made once across a timed-out render's retry.
- A style named in chat wins over the brand's default template; only a template of that name is used as a template.
- One round per brand at a time, of either kind, and one render per brand at a time (ENG-1741). A note claims the round (ready → running, guarded on `updated_at`) before its edit is paid for, and gives it back if anything after that fails.
- Each look is held and settled through `runChargedPaint`; a note's version is a redo (own hold, outside the weekly cap). Charges are counted over every version, and a look shown is its newest version that did not fail.
- A model answer that did not finish (`finish_reason` other than `stop`) is never used; the reader also refuses a read whose timed screens cover less than 70% of the reel.
- A clip with its own words burned in is boxed, never cropped.
- The stock clip and previews are fetched from the configured site address (`appSiteUrl`), never from a request's host.

## Not yet

- Two clips on screen at once: `pages.reel_two_up` is stored but not drawn.
- Templates draw headlines in look-alike fonts; an example in a narrower face comes out smaller until brand fonts are matched.
