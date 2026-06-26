// Builds the AGENT-HANDOVER assembly prompt for an episode. The website emits
// this string (per episode, from its own clips/narration) and the client runs it
// on their own laptop with a coding agent + ffmpeg — no VPS render. Pure string
// generation: no I/O here, the route supplies the data.

export interface HandoverShot {
  sceneNumber: number
  shotNumber: number
  durationSec: number
  transition: string | null
  videoUrl: string
}
export interface HandoverScene {
  sceneNumber: number
  narrationUrl: string | null
}
export interface HandoverInput {
  projectName: string
  aspectRatio: string | null
  shots: HandoverShot[]   // narrative order
  scenes: HandoverScene[] // narrative order
  // generate_audio on → keep each clip's native audio (ambience + SFX) UNDER the
  // voiceover instead of dropping it (Feature A). off → narration-only (legacy).
  // Optional (defaults on) so callers that don't set it get the richer default.
  keepAmbient?: boolean
}

const DIMS: Record<string, string> = { '9:16': '720×1280', '16:9': '1280×720', '1:1': '720×720' }

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'film'

export function buildHandoverPrompt(input: HandoverInput): string {
  const { projectName, aspectRatio, shots, scenes, keepAmbient = true } = input
  // Feature A: with native audio on, mix the clip's own ambience/SFX in under the
  // voiceover instead of muting it; otherwise narration-only (the old behavior).
  const ambientInstr = keepAmbient
    ? "keep each clip's own audio UNDER the voiceover — `amix` the narration at full volume with the clip audio ducked to ~0.25 gain, so ambience + SFX stay audible beneath the narration"
    : "drop the clips' own ambient audio"
  const dims = DIMS[aspectRatio ?? '9:16'] ?? '720×1280'
  const fps = 24
  const dip = 0.25     // optional dip-to-black between scenes (NOT a cross-dissolve)
  const leadIn = 0.7   // visuals before narration starts
  const tail = 2.0     // visuals after narration ends (the ending breathes)
  const aFade = 0.3    // audio fade in/out
  const out = `${slug(projectName)}_final.mp4`

  // First/last scene are defined by CLIP ORDER (the complete rendered set) —
  // NEVER by the narration list, which may be partial: a deliberately silent
  // ending scene, an empty script_text, or a failed TTS leaves a scene with no
  // WAV. Keying the lead-in/tail off the narration list mis-buffers those cases.
  const sceneOrder = Array.from(new Set(shots.map(s => s.sceneNumber)))
  const firstScene = sceneOrder[0]
  const lastScene = sceneOrder[sceneOrder.length - 1]

  // Only narrated scenes that actually have clips matter for assembly.
  const narrationByScene = new Map(
    scenes
      .filter(s => s.narrationUrl && sceneOrder.includes(s.sceneNumber))
      .map(s => [s.sceneNumber, s.narrationUrl as string] as [number, string]),
  )
  const withNarration = narrationByScene.size > 0
  const firstNarrated = narrationByScene.has(firstScene)
  const lastNarrated = narrationByScene.has(lastScene)

  const clipRows = shots.map((s, i) =>
    `| ${i + 1} | ${s.sceneNumber} | ${s.shotNumber} | ${s.durationSec}s | ${s.transition ?? 'cut'} | ${s.videoUrl} |`
  ).join('\n')

  const narrRows = sceneOrder
    .filter(n => narrationByScene.has(n))
    .map(n => `| ${n} | ${narrationByScene.get(n)} |`)
    .join('\n')

  const narrationBlock = withNarration
    ? `**Narration audio (one WAV per scene — already voiced; scenes NOT listed here have no narration, by design — leave them silent):**

| Scene | URL |
|---|---|
${narrRows}
`
    : `_No narration was generated for this episode — assemble video-only (skip the narration steps; keep each clip's own audio or mute, your call)._
`

  // End-of-film breath, keyed off clip order (robust to an un-narrated last scene).
  // The first-scene lead-in is handled inline in the narration step below.
  const lastBuffer = lastNarrated
    ? `after Scene ${lastScene}'s narration ends, hold its last frame (\`tpad\`) so the film closes on ~${tail}s of quiet visuals (this appends a freeze — it does NOT slow the footage)`
    : `Scene ${lastScene} has no narration — after it plays, append a ${tail}s hold of its last frame (\`tpad\`) so the ending breathes`

  return `# Story Studio — Final Assembly Handover: "${projectName}"

You are a coding agent running on the user's own computer. Assemble the ${shots.length} rendered shot clips below into ONE continuous short film${withNarration ? ' with a continuous voiceover narration' : ''} and smooth scene transitions — entirely **locally** (no cloud render). Work in a fresh folder. Produce \`${out}\`.

---

## STEP 0 — PREFLIGHT (do this first; do not skip)

Verify the machine has what's needed; run and report each:

\`\`\`bash
ffmpeg -version    # required (video stitching)
ffprobe -version   # required (reads clip durations) — ships with ffmpeg
curl --version     # required (downloads the media)
\`\`\`

If \`ffmpeg\`/\`ffprobe\` is missing, STOP and tell the user to install it with the command for their OS, then re-run:
- **macOS:** \`brew install ffmpeg\`  (no Homebrew? https://brew.sh)
- **Windows:** \`winget install Gyan.FFmpeg\`  (or \`choco install ffmpeg\`)
- **Linux (Debian/Ubuntu):** \`sudo apt update && sudo apt install -y ffmpeg\`

Confirm ~1 GB free disk. Only proceed once all three tools report a version.

---

## INPUTS

**Format:** ${dims} (${aspectRatio ?? '9:16'}), ${fps} fps. Output H.264 + AAC. **Transitions: HARD CUTS** (do NOT cross-dissolve — blending different shots ghosts/intertwines them); optionally a ${dip}s dip-to-black between scenes.${withNarration ? ` **Audio buffer:** ${leadIn}s lead-in before narration, ${tail}s tail after it ends, ${aFade}s fade in/out.` : ''}

**Clips (in narrative order):**

| # | Scene | Shot | Dur | Transition | URL |
|---|---|---|---|---|---|
${clipRows}

${narrationBlock}
---

## STEPS

1. **Download** all ${shots.length} clips → \`clip01.mp4 …\`${withNarration ? ', and the narration WAVs → `scene1.wav …`' : ''}. Verify each file is non-empty.
2. **One segment per scene:** group clips by Scene; concat each scene's clips at their **NATURAL length** (normalize \`scale=${dims.replace('×', ':')},setsar=1,fps=${fps},format=yuv420p\`). **Never change playback speed** — do NOT \`setpts\`/time-stretch the video. The scripts are written to fit each scene's clip length, so the voiceover lays over the natural-speed video.${withNarration ? ` **Ending breath (by clip order):** ${lastBuffer}.` : ''} Save \`seg{scene}.mp4\`.
3. **Join with HARD CUTS** — \`concat\` the scene segments back-to-back (no overlap, no \`xfade\`). Cross-dissolving different shots makes them ghost/intertwine, so avoid it. (Optional polish: a ${dip}s dip-to-black at each scene boundary — fade the seg's last ${dip}s to black + the next seg's first ${dip}s from black; still NOT a cross-dissolve.)
${withNarration ? `4. **Continuous narration with buffers:** for each scene that has a WAV, place it on the timeline at that scene's segment start${firstNarrated ? ` — except Scene ${firstScene}, whose WAV starts ${leadIn}s into its segment (the lead-in)` : ''}; \`amix\` them into one track; apply \`afade\` ${aFade}s in/out; ${ambientInstr}. Un-narrated scenes simply play with ${keepAmbient ? "their own clip audio (no voice over them)" : "no voice over them"}.${lastNarrated ? ` The ${tail}s tail at the end means the final shot holds *after* the last line — the ending breathes.` : ''}
5. ` : `4. `}**Export** \`${out}\` (H.264 \`yuv420p\`${withNarration ? ' + AAC' : ''}), then \`ffprobe\` it, report the duration${withNarration ? ' + that it has one video and one audio stream' : ''}, and open it for the user.

### Notes
- All links are public; no API keys or accounts needed — everything runs locally.
- **Do not change speed anywhere — video OR audio.** Clips play at their natural recorded speed and the narration plays at its natural recorded speed (no \`setpts\`, no \`atempo\`). The script is written to fit each scene's length, so the voiceover lays over the video without stretching either.
${withNarration ? '- If a scene\'s narration is a little shorter than its clips, the scene just plays out its last moments in silence — that\'s fine, leave it.\n' : ''}`
}
