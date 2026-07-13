// Builds the AGENT-HANDOVER assembly prompt for a UGC reel. The website emits this
// string (per reel, from its own presenter/b-roll/music assets) and the client runs it
// on their own laptop with a coding agent + ffmpeg — no VPS/Remotion render. PURE string
// generation: no I/O, no network here; the route resolves the permanent URLs + spec and
// passes them in. Mirrors src/lib/story-studio/build-handover.ts.

import {
  BRAND_FONTS,
  COLOR_CHARCOAL,
  COLOR_CORAL,
  MUSIC_DUCK_DB,
  type OverlayCard,
  type OverlayKind,
  type ReelFormat,
  type ReelSpec,
  type ReelSegment,
} from '@/lib/ai/reel/reel-models'

export interface ReelHandoverInput {
  reelFormat: ReelFormat
  reelSpec: ReelSpec
  /** ugc_ad: the permanent Supabase presenter MP4 — its baked audio is the master track. */
  presenterVideoUrl?: string
  /** faceless: the permanent standalone VO WAV — the master track (no presenter video). */
  voiceAudioUrl?: string
  /** ordered permanent Supabase URLs, one per b-roll segment (in segment order); `null` for a
   *  segment whose clip failed (faceless holds the previous frame there — kept as a slot so the
   *  remaining clips stay aligned to their own segments). */
  brollClipUrls: (string | null)[]
  /** permanent Supabase URL of the chosen music track (optional). */
  musicUrl?: string
  aspectRatio: string
}

const DIMS: Record<string, string> = { '9:16': '1080×1920', '16:9': '1920×1080', '1:1': '1080×1080' }
const FPS = 30
const HARD_TAIL = 2.0 // held last-frame tail on a trailing b-roll span

/** Font per overlay kind: Fraunces (headline) for hook/stat/cta, Inter (body) for supporting task cards. */
function overlayFont(kind: OverlayKind): string {
  return kind === 'task' ? BRAND_FONTS.body : BRAND_FONTS.headline
}

/** seconds → ASS timecode H:MM:SS.cc (centiseconds — the exact segment boundary, no off-by-one). */
function assTime(sec: number): string {
  const cs = Math.round(sec * 100)
  const h = Math.floor(cs / 360000)
  const m = Math.floor((cs % 360000) / 6000)
  const s = Math.floor((cs % 6000) / 100)
  const c = cs % 100
  const pad = (n: number, w = 2) => String(n).padStart(w, '0')
  return `${h}:${pad(m)}:${pad(s)}.${pad(c)}`
}

/** #RRGGBB → ASS &HAABBGGRR& (opaque). */
function toAssColor(hex: string): string {
  const h = hex.replace('#', '')
  const r = h.slice(0, 2)
  const g = h.slice(2, 4)
  const b = h.slice(4, 6)
  return `&H00${b}${g}${r}`.toUpperCase()
}

function overlayText(card: OverlayCard): string {
  const emphasis = card.emphasisText
    ? ` {\\c${toAssColor(COLOR_CORAL)}}${card.emphasisText}{\\c}` // ${COLOR_CORAL} emphasis / number
    : ''
  const base = card.text.replace(/[\r\n]+/g, ' ')
  return `${base}${emphasis}`
}

/** One ASS Dialogue event per overlay card, timed to its segment. Stat card gets a \t fade/scale. */
function overlayDialogue(seg: ReelSegment): string | null {
  const card = seg.overlay
  if (!card) return null
  const style = card.kind === 'task' ? 'Supporting' : 'Card'
  // stat card = a \t fade+scale reveal (documented: NOT a ticking counter), others optional 1.02× push-in.
  const anim =
    card.kind === 'stat'
      ? `{\\fscx80\\fscy80\\alpha&HFF&\\t(0,350,\\fscx100\\fscy100\\alpha&H00&)}`
      : `{\\t(0,400,\\fscx102\\fscy102)}` // optional per-card 1.02× push-in nudge
  return `Dialogue: 0,${assTime(seg.startSec)},${assTime(seg.endSec)},${style},,0,0,0,,${anim}${overlayText(card)}`
}

export function buildReelHandover(input: ReelHandoverInput): string {
  const { reelFormat, reelSpec, presenterVideoUrl, voiceAudioUrl, brollClipUrls, musicUrl, aspectRatio } = input

  const segments = reelSpec.segments
  const dims = DIMS[aspectRatio] ?? DIMS['9:16']
  const scale = dims.replace('×', ':')
  const totalSec = segments.reduce((max, s) => Math.max(max, s.endSec), 0)
  const isFaceless = reelFormat === 'faceless'

  // Master audio: ugc_ad → the presenter MP4's own continuous baked track; faceless → the standalone VO WAV.
  const masterAudioUrl = isFaceless ? voiceAudioUrl : presenterVideoUrl
  const masterAudioLabel = isFaceless ? 'the standalone voiceover WAV' : "the presenter clip's own baked audio"

  // Map b-roll clips to their segments IN ORDER (one URL per b-roll segment).
  let brollIdx = 0
  const timelineRows = segments.map((seg, i) => {
    const win = `${seg.startSec}s → ${seg.endSec}s`
    const dur = +(seg.endSec - seg.startSec).toFixed(3)
    let source: string
    if (seg.kind === 'broll') {
      // A null slot = this segment's clip failed; faceless holds the previous frame here. The slot
      // is kept so later clips stay aligned to their own segments (never compact this away).
      const url = brollClipUrls[brollIdx] ?? '(clip unavailable — hold the previous frame for this window)'
      source = `b-roll #${brollIdx + 1} → ${url}`
      brollIdx += 1
    } else {
      source = `presenter[${seg.startSec}:${seg.endSec}]`
    }
    const overlay = seg.overlay ? `${seg.overlay.kind}${seg.overlay.emphasisText ? ` "${seg.overlay.emphasisText}"` : ''}` : '—'
    return `| ${i + 1} | ${seg.kind} | ${seg.vinRole} | ${win} | ${dur}s | ${source} | ${overlay} |`
  })

  // Downloadable clips only (skip null slots — a failed clip has no file to fetch).
  const downloadableBrollUrls = brollClipUrls.filter((u): u is string => !!u)
  const brollList = downloadableBrollUrls.map((u, i) => `${i + 1}. ${u}`).join('\n')

  const lastSeg = segments[segments.length - 1]
  const trailingBroll = lastSeg?.kind === 'broll'

  const overlayEvents = segments
    .map(overlayDialogue)
    .filter((d): d is string => d !== null)
    .join('\n')
  const overlayCount = segments.filter(s => s.overlay).length

  // ---- video-timeline step (format-aware) ----
  const videoTimelineStep = isFaceless
    ? `**Video (faceless — no presenter):** concat the b-roll clips in the order above to cover the full ${totalSec}s. Trim/time-stretch each clip to its window length (\`setpts=(target/raw)*PTS\`, \`-an\`, normalize \`scale=${scale},setsar=1,fps=${FPS},format=yuv420p\`). HARD CUTS only — join with \`concat\`, never \`xfade\`.`
    : `**Video (ugc_ad — insert edit, KTD2):** build the cut timeline \`presenter[0:t0] + broll1 + presenter[t1:t2] + broll2 …\` — an \`aroll\` segment shows \`presenter[start:end]\`; a \`broll\` segment REPLACES the video for its window while the presenter audio keeps running underneath. Trim each source to its window (\`-ss\`/\`-t\`, re-encode), stretch b-roll to its window with \`setpts\`, normalize \`scale=${scale},setsar=1,fps=${FPS},format=yuv420p\`, then \`concat\` (HARD CUTS, no \`xfade\`).`

  const audioMuxStep = isFaceless
    ? `mux the standalone VO (\`voiceAudioUrl\`) as the master track; set the whole render to the VO length with \`-t <VO duration>\` (\`ffprobe\` it). Do NOT rely on \`-shortest\`.`
    : `mux the CONTINUOUS presenter audio (the MP4's own baked track) over the full concatenated timeline; length = the presenter clip's duration (\`-t <presenter duration>\`). Do NOT rely on \`-shortest\`. Drop the b-roll clips' own audio (\`-an\` while building video).`

  return `# UGC Reel — Final Assembly Handover (${reelFormat})

You are a coding agent running on the user's own computer. Assemble the presenter/voiceover + ${downloadableBrollUrls.length} b-roll clip(s) below into ONE branded 9:16 reel — interleaved A-roll/B-roll, burned-in brand overlays + word-level captions, and ducked background music — entirely **locally** (no cloud render). Work in a fresh folder. Produce \`reel_final.mp4\`.

---

## STEP 0 — PREFLIGHT (do this first; do not skip)

Verify the machine has what's needed; run and report each:

\`\`\`bash
ffmpeg -version    # required (video stitching + ASS burn + audio duck)
ffprobe -version   # required (reads clip/VO durations) — ships with ffmpeg
curl --version     # required (downloads the media + fonts)
\`\`\`

If \`ffmpeg\`/\`ffprobe\` is missing, STOP and tell the user to install it, then re-run:
- **macOS:** \`brew install ffmpeg\`  (no Homebrew? https://brew.sh)
- **Windows:** \`winget install Gyan.FFmpeg\`  (or \`choco install ffmpeg\`)
- **Linux (Debian/Ubuntu):** \`sudo apt update && sudo apt install -y ffmpeg\`

**Brand fonts** — download the TTFs into \`./fonts/\` (libass reads them via \`fontsdir\`):

\`\`\`bash
mkdir -p fonts
curl -L -o fonts/Fraunces.ttf "https://github.com/google/fonts/raw/main/ofl/fraunces/Fraunces%5BSOFT%2CWONK%2Copsz%2Cwght%5D.ttf"
curl -L -o fonts/Inter.ttf    "https://github.com/google/fonts/raw/main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf"
\`\`\`

**Captions engine** — check for whisper (word-level captions):

\`\`\`bash
whisper --help >/dev/null 2>&1 && echo "whisper: OK" || echo "whisper: MISSING — fall back to even-spacing captions"
\`\`\`

If whisper is absent, do NOT block: split the caption text evenly across each segment's window instead (see STEP 3). Confirm ~1 GB free disk. Only proceed once ffmpeg/ffprobe/curl report a version.

---

## INPUTS

**Format:** ${dims} (${aspectRatio}), ${FPS} fps, total ≈ ${totalSec}s. Output H.264 + AAC. **Fonts:** ${BRAND_FONTS.headline} (hook / stat / CTA), ${BRAND_FONTS.body} (supporting + captions). **Colors:** coral ${COLOR_CORAL} (numbers / emphasis), charcoal ${COLOR_CHARCOAL} (card boxes / caption text).

**Master audio track:** ${masterAudioLabel} — \`${masterAudioUrl ?? '(MISSING — a ' + reelFormat + ' reel needs its master audio source)'}\`
${isFaceless ? '' : `**Presenter video (A-roll, baked VO):** \`${presenterVideoUrl ?? '(MISSING presenter MP4)'}\`\n`}
**B-roll clips (in segment order — download as \`broll01.mp4 …\`):**

${brollList || '_(no b-roll segments — presenter-only reel)_'}

${musicUrl ? `**Music:** \`${musicUrl}\` (ducked to ≈ ${MUSIC_DUCK_DB} dB under the voice)` : '_No music track selected — skip STEP 4 (music + duck)._'}

**All URLs above are PERMANENT Supabase URLs.** Never substitute a provider CDN URL (BytePlus / DashScope / HeyGen) — those expire before this prompt runs.

---

## A/B-ROLL CUT TIMELINE

Segment boundaries are exact (from the reel spec). B-roll clips map to \`broll\` rows IN ORDER.

| # | Kind | VIN role | Window | Dur | Source | Overlay |
|---|---|---|---|---|---|---|
${timelineRows.join('\n')}

---

## STEPS

1. **Download** the master audio${isFaceless ? '' : ' + presenter MP4'} and all ${downloadableBrollUrls.length} b-roll clip(s) above. Verify each file is non-empty (\`ffprobe\`).
2. **Build the video timeline.** ${videoTimelineStep} Then **audio:** ${audioMuxStep}
   - **Trimming = RE-ENCODE.** When cutting a clip to a window, re-encode (\`-c:v libx264\`) — NEVER \`-c:v copy\` + \`-shortest\` (that silently fails to trim, e.g. 30s → 47.7s with A/V desync).
3. **Captions (local).** Run whisper on the master VO (${masterAudioLabel}) → word/phrase timings → ASS caption events in a \`Caption\` style (${BRAND_FONTS.body}${isFaceless ? ', LARGER for faceless — captions carry the message with no presenter' : ''}). If whisper is missing, evenly space each segment's \`captionText\` across its window.
4. **Overlays + captions → one \`overlays.ass\`.** Use these styles and the pre-computed Dialogue events (times already in centiseconds — do not re-round):

\`\`\`ass
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, OutlineColour, BackColour, Bold, Alignment, MarginV
; Card = hook/stat/CTA — ${BRAND_FONTS.headline}, charcoal ${COLOR_CHARCOAL} box, coral ${COLOR_CORAL} emphasis
Style: Card,${BRAND_FONTS.headline},96,&H00FFFFFF,${toAssColor(COLOR_CHARCOAL)},${toAssColor(COLOR_CHARCOAL)},1,2,220
; Supporting = numbered task cards — ${BRAND_FONTS.body}, number rendered coral ${COLOR_CORAL}
Style: Supporting,${BRAND_FONTS.body},72,&H00FFFFFF,${toAssColor(COLOR_CHARCOAL)},${toAssColor(COLOR_CHARCOAL)},1,2,260
; Caption = word-level VO captions — ${BRAND_FONTS.body}
Style: Caption,${BRAND_FONTS.body},${isFaceless ? 84 : 64},&H00FFFFFF,${toAssColor(COLOR_CHARCOAL)},&H64000000,1,2,120

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${overlayEvents || '; (no overlay cards on this reel)'}
\`\`\`

   There are **${overlayCount} overlay card(s)**. The **stat** card animates with a \`\\t\` fade+scale reveal — this is a documented fade/scale, **NOT a ticking counter**. Emphasis fragments / task numbers are wrapped in \`{\\c${toAssColor(COLOR_CORAL)}}\` (coral ${COLOR_CORAL}). Append the whisper caption events under the same \`[Events]\` block.
${musicUrl ? `5. **Music + duck.** Mix the music under the voice with sidechain compression keyed on the VO:

\`\`\`bash
ffmpeg -i video_with_voice.mp4 -i music.mp3 -filter_complex \\
  "[0:a]asplit=2[voice][key]; \\
   [1:a]volume=${MUSIC_DUCK_DB}dB[music]; \\
   [music][key]sidechaincompress=threshold=0.05:ratio=8:attack=20:release=300[ducked]; \\
   [voice][ducked]amix=inputs=2:duration=first:dropout_transition=0[mix]" \\
  -map 0:v -map "[mix]" -c:v copy -c:a aac music_mixed.mp4
\`\`\`

   The music sits at ≈ ${MUSIC_DUCK_DB} dB and \`sidechaincompress\` ducks it further whenever the voice is present; \`amix\` recombines.
6. ` : `5. `}**Burn + export.** One pass — burn the ASS (overlays + captions) with the brand fonts and export ${aspectRatio} H.264/AAC:

\`\`\`bash
ffmpeg -i ${musicUrl ? 'music_mixed.mp4' : 'video_with_voice.mp4'} \\
  -vf "ass=overlays.ass:fontsdir=./fonts,scale=${scale}:force_original_aspect_ratio=decrease,pad=${scale}:(ow-iw)/2:(oh-ih)/2" \\
  -c:v libx264 -pix_fmt yuv420p -c:a aac -movflags +faststart reel_final.mp4
\`\`\`

   Then \`ffprobe reel_final.mp4\`, report the duration + that it has one video and one audio stream, confirm it is ${aspectRatio}, and open it for the user.

---

## RECIPE INVARIANTS (do not deviate)

- **HARD CUTS between A-roll and B-roll — never cross-dissolve.** Blending dissimilar shots ghosts/intertwines them. Optional polish only: a 0.25s dip-to-black at a boundary (still NOT a cross-dissolve).
- **Trimming re-encodes.** Never \`-c:v copy\` + \`-shortest\` to trim — it silently keeps the full clip and desyncs A/V. Use \`-ss\`/\`-t\` with \`-c:v libx264\`.
- **Segment tail is keyed off CLIP ORDER, not the VO/caption list.** A silent b-roll span (no VO under it) keeps its natural length; ${trailingBroll ? `the reel ENDS on a b-roll span, so append a ${HARD_TAIL}s hold of its last frame (\`tpad=stop_mode=clone:stop_duration=${HARD_TAIL}\`) so the ending breathes.` : `the reel ends on a presenter (A-roll) span, so it carries its own ending — no extra held-frame tail needed.`}
- **Embed only the PERMANENT Supabase URLs listed above.** Never a provider CDN URL — they expire before the user runs this prompt.

### Notes
- All links are public; no API keys or accounts needed — everything runs locally.
- Master audio governs sync: ${masterAudioLabel} is the timeline's clock — everything else is cut/stretched to it.
`
}
