/**
 * Paper-Explainer local-assembly handover (U8).
 *
 * Emits a markdown prompt the user runs on their own laptop with a coding agent + ffmpeg to
 * stitch the paper-explainer: per cut → a 10 fps-decimated Seedance clip / a still with stepped
 * Ken-Burns / an ffmpeg-native charcoal-serif text card; on-screen text overlaid in post; gap-free
 * hard-cut concat + VO mux at the EDL timecodes. NO PIL/Python — text cards are drawtext/ASS.
 * Assembly stays LOCAL (Vercel has no ffmpeg); this is a PURE string builder (no I/O, no spend).
 *
 * Plan: docs/plans/2026-07-03-002-feat-paper-explainer-url-to-video-plan.md (U8).
 */

import type { PaperCut, PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

export interface PaperHandoverInput {
  cutSheet: PaperCutSheet
  /** cutId → approved still url (a reuseStill cut resolves to the referenced cut's still). */
  stillsByCutId: Record<string, string>
  /** cutId → completed Seedance clip url (only for seedance cuts that rendered). */
  clipsByCutId: Record<string, string>
  /** the rendered VO WAV url the EDL is timed to. */
  voUrl: string
}

type CutSource =
  | { kind: 'clip'; url: string }
  | { kind: 'still'; url: string }
  | { kind: 'card' }
  | { kind: 'missing' }

/** What actually gets rendered for a cut: its clip / its still (also the held-frame fallback) / a text card. */
function resolveSource(cut: PaperCut, stills: Record<string, string>, clips: Record<string, string>): CutSource {
  if (cut.tier === 'text') return { kind: 'card' }
  const stillUrl = stills[cut.reuseStill ?? cut.id]
  if (cut.tier === 'seedance') {
    const clipUrl = clips[cut.id]
    if (clipUrl) return { kind: 'clip', url: clipUrl }
    if (stillUrl) return { kind: 'still', url: stillUrl } // clip failed → hold the still frame
    return { kind: 'missing' }
  }
  return stillUrl ? { kind: 'still', url: stillUrl } : { kind: 'missing' }
}

function fmt(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`
}

export function buildPaperHandover(input: PaperHandoverInput): string {
  const { cutSheet, stillsByCutId, clipsByCutId, voUrl } = input
  const { video, cuts } = cutSheet

  const rows = cuts.map((cut, i) => {
    const src = resolveSource(cut, stillsByCutId, clipsByCutId)
    const dur = (cut.endS - cut.startS).toFixed(1)
    const render =
      src.kind === 'card' ? `TEXT CARD "${cut.onScreenText ?? cut.voText}"`
      : src.kind === 'clip' ? `CLIP ${src.url}  (decimate to ${video.cadenceFps} fps)`
      : src.kind === 'still' ? `STILL ${src.url}  (Ken-Burns ${cut.kenburns ?? 'in'}${cut.tier === 'seedance' ? ' — held frame, clip failed' : ''})`
      : `⚠ MISSING asset — render a blank cream plate for ${dur}s`
    const overlay = cut.onScreenText && src.kind !== 'card' ? `\n     overlay (post, ~0.80×H, charcoal/red): "${cut.onScreenText}"` : ''
    return `${(i + 1).toString().padStart(2, '0')}. cut ${cut.id} · ${fmt(cut.startS)}–${fmt(cut.endS)} (${dur}s) · style ${cut.style}\n     ${render}${overlay}`
  }).join('\n')

  const seedanceCount = cuts.filter(c => c.tier === 'seedance').length
  const stillCount = cuts.filter(c => c.tier === 'static').length
  const cardCount = cuts.filter(c => c.tier === 'text').length

  return `# Paper-Explainer — Final Assembly Handover

You are a coding agent running on the user's own computer. Assemble the A47 **paper-explainer** —
ink-engraving + torn-paper collage stills, stepped stop-motion clips, charcoal-serif text cards,
on-screen overlays — entirely **locally** with ffmpeg (no cloud render). Work in a fresh folder.
Produce \`paper_explainer_final.mp4\` — **${video.canvas.w}×${video.canvas.h}, ${video.fps} fps timeline, ${video.cadenceFps} fps stepped cadence**, ${video.totalDurationS.toFixed(1)}s, VO-synced.

---

## STEP 0 — PREFLIGHT (do this first; do not skip)
\`\`\`bash
ffmpeg -version    # required (decimate, zoompan, drawtext, concat, mux)
ffprobe -version   # required (reads clip/VO durations)
curl --version     # required (downloads the stills, clips, VO, font)
\`\`\`
If \`ffmpeg\`/\`ffprobe\` is missing, STOP and tell the user to install it, then re-run:
- **macOS:** \`brew install ffmpeg\`  · **Windows:** \`winget install Gyan.FFmpeg\`  · **Linux:** \`sudo apt install -y ffmpeg\`

Text cards are rendered **ffmpeg-native** (drawtext) — **no PIL/Python**. Download a serif font:
\`\`\`bash
mkdir -p assets && curl -L -o assets/serif.ttf "https://github.com/google/fonts/raw/main/ofl/tinos/Tinos-Regular.ttf"
\`\`\`
Only proceed once ffmpeg/ffprobe/curl report a version and \`assets/serif.ttf\` exists.

---

## INPUTS
- **Voiceover:** \`${voUrl}\`  (the master clock — every segment is timed to the EDL below, then the VO is muxed last)
- **Canvas / cadence:** ${video.canvas.w}×${video.canvas.h} · timeline ${video.fps} fps · **stepped cadence ${video.cadenceFps} fps** · total ${video.totalDurationS.toFixed(1)}s
- **Palette:** cream plate \`#FDEED8\`, charcoal ink \`#242424\`, loss/strike accent red \`#C0392B\` (${cardCount} text cards · ${stillCount} stills · ${seedanceCount} clips)

## EDL (gap-free, in order — each segment is EXACTLY its listed duration)
\`\`\`
${rows}
\`\`\`

---

## STEPS
Build ONE segment per cut, each trimmed/padded to EXACTLY \`endS − startS\`, then hard-cut concat and mux the VO.

**1) Seedance clips → stepped ${video.cadenceFps} fps, trimmed to the cut duration:**
\`\`\`bash
ffmpeg -i clip.mp4 -vf "fps=${video.cadenceFps},scale=${video.canvas.w}:${video.canvas.h}:force_original_aspect_ratio=increase,crop=${video.canvas.w}:${video.canvas.h}" -t <dur> seg_XX.mp4
\`\`\`

**2) Stills → stepped Ken-Burns (3–7% zoom; \`in\`=push, \`out\`=pull, \`drift\`=pan), held for the cut duration:**
\`\`\`bash
ffmpeg -loop 1 -i still.png -t <dur> -r ${video.cadenceFps} \\
  -vf "scale=${video.canvas.w * 2}:-1,zoompan=z='min(zoom+0.0005,1.06)':d=<dur*${video.cadenceFps}>:s=${video.canvas.w}x${video.canvas.h},fps=${video.cadenceFps}" seg_XX.mp4
\`\`\`

**3) Text cards → charcoal serif on the cream plate (ffmpeg-native, no PIL); red only for loss/strike words:**
\`\`\`bash
ffmpeg -f lavfi -i color=c=0xFDEED8:s=${video.canvas.w}x${video.canvas.h}:d=<dur>:r=${video.fps} \\
  -vf "drawtext=fontfile=assets/serif.ttf:text='<ON-SCREEN TEXT>':fontcolor=0x242424:fontsize=120:x=(w-tw)/2:y=(h-th)/2:line_spacing=20" seg_XX.mp4
\`\`\`

**4) On-screen overlays (post, never baked into a still/clip)** — for any cut with on-screen text, add a drawtext at ~0.80×H over its segment (charcoal, red for numbers signalling loss).

**5) Concat (hard cuts, gap-free) + mux the VO:**
\`\`\`bash
printf "file 'seg_01.mp4'\\nfile 'seg_02.mp4'\\n..." > list.txt
ffmpeg -f concat -safe 0 -i list.txt -c copy silent.mp4
ffmpeg -i silent.mp4 -i voiceover.wav -map 0:v -map 1:a -c:v copy -shortest paper_explainer_final.mp4
\`\`\`

---

## RECIPE INVARIANTS (do not deviate)
- **Hard cuts only** — never cross-dissolve (it ghosts dissimilar paper textures). An optional 0.15s dip-to-black is fine.
- **Stepped ${video.cadenceFps} fps cadence** on every visual segment (clips decimated, stills rendered at ${video.cadenceFps}) — this is the stop-motion look.
- **Gap-free** — the segments tile the VO exactly; the VO is the clock. Trim each segment to its EDL duration.
- **On-screen text is overlaid in post, NEVER baked** into a still/clip (baked text warps). One accent per cut: red = loss only.
- **No human faces** anywhere (house style).
`
}
