---
title: "feat: daVinci-MagiHuman Quality Comparison Experiment"
type: feat
status: active
date: 2026-03-26
brainstorm: docs/brainstorms/2026-03-26-davinci-magihuman-experiment-brainstorm.md
---

# daVinci-MagiHuman Quality Comparison Experiment

## Overview

Run a time-boxed experiment on a rented RunPod H100 to compare [daVinci-MagiHuman](https://github.com/GAIR-NLP/daVinci-MagiHuman) (open-source 15B model) against BytePlus OmniHuman 1.5 (current production). Goal: determine if MagiHuman quality justifies future production integration. Budget: < $10 total. Duration: ~2-3 hours.

**Not building**: Any production integration. This is research only.

---

## Phase 1: RunPod Environment Setup

### 1.1 Create the Pod

1. Go to [runpod.io](https://runpod.io) → **Deploy** → **GPU Cloud**
2. Select **H100 SXM** (80GB VRAM) — spot instance at ~$2.49/hr
3. Template: **RunPod PyTorch** (or blank Docker template)
4. Set container disk: **100GB** (model weights + outputs)
5. Set volume: **50GB** persistent (for saving outputs before teardown)
6. Open ports: `8888` (Jupyter), `22` (SSH)
7. Deploy → note the **Pod ID** and **SSH command**

> ⚠️ Start a timer when the pod starts — you're paying by the minute.

### 1.2 Connect via SSH

```bash
# RunPod provides the exact command in the UI, e.g.:
ssh root@<pod-ip> -p <port> -i ~/.ssh/id_rsa
```

### 1.3 Pull and Start Docker Container

```bash
# Pull MagiHuman image (~20-30GB download, allow 10-15 min)
docker pull sandai/magi-human:latest

# Run with GPU access
docker run -it --gpus all \
  -v /workspace:/workspace \
  --name magihuman \
  sandai/magi-human:latest bash
```

### 1.4 Download Model Weights

Inside the container:

```bash
# Install huggingface_hub if not present
pip install huggingface_hub -q

# Download all checkpoints (~30-50GB)
python -c "
from huggingface_hub import snapshot_download
snapshot_download(
  repo_id='GAIR/daVinci-MagiHuman',
  local_dir='/workspace/checkpoints',
  ignore_patterns=['*.md', '*.txt']
)
"

# Verify download
du -sh /workspace/checkpoints/
ls /workspace/checkpoints/
```

> Expected subdirectories: `base/`, `distill/`, `sr_540p/`, `sr_1080p/`, `t5gemma/`, `vae/`, `stable-audio/`

### 1.5 Update Config Paths

```bash
# Each example has a config.json that needs absolute checkpoint paths
# Update all configs at once:
cd /workspace
git clone https://github.com/GAIR-NLP/daVinci-MagiHuman.git

# Edit each config file to point to /workspace/checkpoints/
# e.g., example/base/config.json, example/distill/config.json
# example/sr_540p/config.json, example/sr_1080p/config.json

# Check config structure
cat daVinci-MagiHuman/example/base/config.json
```

> 🔍 **Open question**: Exact config key names for checkpoint paths. Inspect the config file and update accordingly.

### 1.6 Smoke Test

```bash
cd /workspace/daVinci-MagiHuman

# Run the base example to verify everything works
bash example/base/run.sh

# Should produce a short video in the output directory
# If it works, move to Phase 2. If not, check error logs.
```

---

## Phase 2: Prepare Test Cases

### 2.1 Select Test Scripts

Pick **3 representative A47 scripts** from production. Good candidates:
- A short financial news story (neutral tone)
- A tech announcement (excited/upbeat tone)
- A political/breaking news item (serious tone)

Extract a **5-second segment** from each — the part where the presenter is speaking naturally (not intro/outro).

### 2.2 Get Reference Images

From our existing presenter composites in Supabase (`figma_templates` bucket / `presenters` table):
- Download `ali_composite_1.jpg` and `aisha_composite_1.jpg`
- These are the reference images currently used with OmniHuman

### 2.3 Prepare Audio Files

> ⚠️ **Key open question**: Does MagiHuman accept external WAV audio, or is TTS built-in only?
> - Check `example/base/config.json` for an `audio_path` or `audio_file` field
> - If yes: extract 5s WAV clips from existing TTS outputs in Supabase
> - If no: we'll use the same text transcript and MagiHuman's built-in TTS

**If external audio supported** (preferred — apples-to-apples comparison):
```bash
# Extract 5s clip from an existing TTS audio file
ffmpeg -i input_tts.mp3 -ss 0 -t 5 -ar 44100 -ac 2 test_audio_1.wav
```

**If built-in TTS only** (fallback):
- Use the same text transcript from the 5-second segment
- Accept that TTS voice will differ between models

### 2.4 File Layout

```
/workspace/test-cases/
  case1-finance/
    script.txt          # Full text of the 5s segment
    audio.wav           # Extracted TTS audio (if external audio supported)
    reference.jpg       # Ali composite image
  case2-tech/
    script.txt
    audio.wav
    reference.jpg
  case3-news/
    script.txt
    audio.wav
    reference.jpg       # Aisha composite image
```

---

## Phase 3: Generate MagiHuman Samples

### 3.1 Understand Config Structure

Before generating, inspect how to pass inputs:

```bash
cat /workspace/daVinci-MagiHuman/example/base/config.json
# Look for: text/prompt field, reference_image field, audio_file field, resolution, output_path
```

### 3.2 Generate at 256p First (Fast Iteration)

For each test case, create a config and run:

```bash
# Copy base config template
cp example/base/config.json /workspace/test-cases/case1-finance/config_256p.json

# Edit: set text, reference_image path, audio_path (if supported), output_path
# vim /workspace/test-cases/case1-finance/config_256p.json

# Run
cd /workspace/daVinci-MagiHuman
CONFIG=/workspace/test-cases/case1-finance/config_256p.json bash example/base/run.sh
```

> Expected time: ~2 seconds per clip at 256p on H100

Repeat for case2, case3.

### 3.3 Test Character Consistency (Critical)

Generate **3 consecutive clips** for case1 using the **same reference image** and verify the presenter looks the same:

```bash
# Generate clip A: lines 1-5 of script
# Generate clip B: lines 6-10 of script
# Generate clip C: lines 11-15 of script

# All use same reference.jpg — check visually that face/identity is consistent
```

> If identity drifts between clips, MagiHuman has a hard blocker for production use.

### 3.4 Best Cases → 1080p

For the best-looking 256p results, run through super-resolution:

```bash
# First generate at base resolution (1.6s)
bash example/base/run.sh  # outputs 256p clip

# Then upscale to 1080p (31s additional)
bash example/sr_1080p/run.sh  # uses 256p output as input

# Total: ~38s per clip for 1080p
```

### 3.5 Organize Outputs

```bash
/workspace/outputs/
  case1-finance/
    magihuman_256p.mp4
    magihuman_1080p.mp4    # if quality warrants it
  case2-tech/
    magihuman_256p.mp4
    magihuman_1080p.mp4
  case3-news/
    magihuman_256p.mp4
    magihuman_1080p.mp4
  consistency-test/
    clip_a.mp4
    clip_b.mp4
    clip_c.mp4
```

---

## Phase 4: Generate OmniHuman Baselines

### 4.1 Use Existing Pipeline

Run the same 3 test cases through the production pipeline on the VPS.

On your local machine:
```bash
# SSH to VPS
ssh -p <port> comfyui-vps

# Trigger a test job via the existing worker API
# Use the same reference image + audio clip
curl -X POST http://localhost:3100/jobs \
  -H 'Content-Type: application/json' \
  -d '{
    "mode": "presenter",
    "scenes": [{
      "text": "...",
      "duration": 5,
      "presenter_image": "https://...",
      "audio_url": "https://..."
    }]
  }'
```

Or use the A47 dashboard to generate a single-scene video manually.

### 4.2 Collect Outputs

Download the 3 OmniHuman clips:
```
/workspace/outputs/
  case1-finance/
    omnihuman_baseline.mp4
  case2-tech/
    omnihuman_baseline.mp4
  case3-news/
    omnihuman_baseline.mp4
```

---

## Phase 5: Evaluation

### 5.1 Side-by-Side Comparison

For each case, watch both clips and score 1-5:

| Criterion | OmniHuman | MagiHuman 256p | MagiHuman 1080p |
|-----------|-----------|----------------|-----------------|
| Lip sync accuracy | | | |
| Facial expressiveness | | | |
| Body movement naturalness | | | |
| Visual quality / artifacts | | | |
| Background coherence | | | |
| Character consistency (multi-clip) | | N/A | N/A |
| **Total** | /25 | /20 | /20 |

### 5.2 Stitch Consistency Test

If character consistency was acceptable in Phase 3, stitch the 3 clips using the existing FFmpeg pipeline:

```bash
# Using the xfadeConcat pattern from worker/pipeline/video.ts
ffmpeg -i clip_a.mp4 -i clip_b.mp4 -i clip_c.mp4 \
  -filter_complex "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]" \
  -map "[v]" consistency_stitched.mp4
```

Watch the full stitched video — does the presenter identity hold across cuts?

### 5.3 Write Findings

Create `/workspace/outputs/FINDINGS.md`:

```markdown
# MagiHuman Experiment Findings — 2026-03-26

## Setup Notes
- Docker image: sandai/magi-human:latest
- Download time: X min
- Model weight size: X GB
- Total setup time: X min

## Audio Input
- External audio supported: YES/NO
- Config key: `audio_path` / N/A

## Quality Scores
[paste table from 5.1]

## Character Consistency
- Score 1-5:
- Notes:

## Stitching
- Pose continuity across clips: good/poor
- Lighting consistency: good/poor

## Recommendation
[ ] Pursue production integration
[ ] More investigation needed (list what)
[ ] Not worth pursuing (reasons)

## Total Cost
- RunPod time: X hrs × $2.49 = $X
```

---

## Phase 6: Save & Teardown

### 6.1 Save Outputs

```bash
# Copy outputs from container to RunPod volume
docker cp magihuman:/workspace/outputs /workspace/experiment-outputs

# Upload to Supabase for permanent storage
# Use the Supabase CLI or the A47 upload endpoint
supabase storage cp -r /workspace/experiment-outputs sb://ai_videos/magihuman-experiment/
```

### 6.2 Download FINDINGS.md Locally

```bash
scp root@<pod-ip>:/workspace/experiment-outputs/FINDINGS.md \
  ~/Documents/AI\ tests/A47\ b2b\ site/a47-newsroom-platform-andre/docs/
```

### 6.3 Terminate the Pod

1. RunPod dashboard → **Stop Pod** (stops billing)
2. Verify it shows **Stopped** status
3. If happy with outputs, click **Terminate** (frees disk, stops storage billing)

> ⚠️ Only terminate after all outputs are saved to Supabase or local. Termination is irreversible.

---

## Phase 7: Integration Feasibility Assessment

> Only proceed here if Phase 5 scores show MagiHuman quality is competitive with OmniHuman.
> The current pipeline is **not touched** until this phase is deliberately started.

### 7.1 Pipeline Impact Summary

MagiHuman would replace the OmniHuman step in `worker/pipeline/omnihuman.ts`. Everything else (TTS, b-roll, FFmpeg assembly, Remotion overlays) stays the same.

**What changes vs current:**

| Concern | Current (OmniHuman) | With MagiHuman | Impact |
|---------|-------------------|----------------|--------|
| Scene processing | 1 API call per scene | N × 5s clips per scene | Medium — loop logic in `scene-processor.ts` |
| Infrastructure | BytePlus API (managed) | RunPod pod (self-managed) | High — new infra to maintain |
| Clip stitching | Not needed | `xfadeConcat()` per scene | Low — pattern already exists |
| Audio sync | Whisper on final audio | Per-clip audio → stitch | Medium — timing orchestrator needs updating |
| Failure handling | BytePlus handles it | You handle GPU pod failures | High — new error surface |
| Cost model | $0.16/s (per use) | $2.49/hr (time-based) | Positive at scale, negative for low volume |

### 7.2 Proposed Integration Architecture

**Approach: Feature flag alongside OmniHuman, not replacing it.**

Add `presenter_model` field to the `video_types` table (already exists) or as a job-level override:

```
video_types.presenter_model: 'omnihuman' | 'magihuman'
```

This routes jobs at the `scene-processor.ts` level:

```
scene-processor.ts
  └─ if presenter_model === 'magihuman'
       → magihuman-client.ts    (new file)
           → splits scene into 5s segments
           → calls RunPod pod API for each segment
           → stitches via xfadeConcat()
           → returns assembled clip URL
  └─ else (default)
       → omnihuman.ts           (unchanged)
```

**New files needed (integration phase only):**
- `worker/pipeline/magihuman-client.ts` — RunPod pod API wrapper, 5s clip loop, segment stitching
- `worker/pipeline/magihuman-stitch.ts` — crossfade concat + audio re-sync for stitched segments
- `src/lib/ai/runpod-manager.ts` — pod health check, start/stop, job routing

**Existing files modified (integration phase only):**
- `worker/scene-processor.ts` — add `presenter_model` branch (~20 lines)
- `worker/timing-orchestrator.ts` — handle per-clip offsets for stitched MagiHuman output

### 7.3 RunPod Persistent Pod vs On-Demand

Two options for production:

**Option A — Persistent pod (always-on)**
- Pod runs 24/7, ~$60/day for H100
- Zero cold start, instant availability
- Makes sense at 30+ videos/day (breaks even vs OmniHuman at $9.60/video)

**Option B — On-demand pod (start/stop per batch)**
- Start pod when job queue has pending MagiHuman jobs, stop when done
- ~$2.49/hr only when generating
- More complex (pod startup ~2-3 min), but much cheaper for low volume
- RunPod API supports programmatic start/stop

**Recommended starting point**: Option B. Use `runpod-manager.ts` to start a pod when the queue has ≥1 MagiHuman job, stop it after 5 min of idle.

### 7.4 Go / No-Go Checklist (from Experiment Results)

Before writing any integration code, verify all of these from Phase 5 findings:

- [ ] Quality score ≥ OmniHuman on at least 3 of 5 criteria
- [ ] Character consistency score ≥ 4/5 across 3 clips
- [ ] Stitched video shows no visible identity drift at cut points
- [ ] External audio accepted via config (or built-in TTS quality is acceptable)
- [ ] Generation time per scene is acceptable (< 5 min for 30s scene = six 5s clips at 38s each)

**If any of the above fail → stop. Do not integrate.**

---

## Acceptance Criteria

- [ ] MagiHuman inference runs successfully on RunPod H100
- [ ] At least 3 test cases generated at 256p
- [ ] At least 1 test case generated at 1080p
- [ ] Character consistency tested (3 consecutive clips, same reference)
- [ ] Side-by-side comparison documented with scores
- [ ] External audio input capability confirmed or denied
- [ ] FINDINGS.md written with recommendation
- [ ] Total spend ≤ $10
- [ ] All outputs saved before teardown
- [ ] Phase 7 go/no-go checklist completed based on findings

---

## Risk & Mitigations

| Risk | Likelihood | Mitigation |
|------|-----------|------------|
| Docker image doesn't work on RunPod | Low | Fall back to Conda install from repo |
| Config format unclear | Medium | Inspect `example/base/run.sh` source + config.json structure before generating |
| No external audio support | Medium | Use same text transcript, compare with same-text OmniHuman baseline |
| Identity drift across clips | Medium | Document as blocker if severe; explore reference_image strength params |
| Model weights > 50GB disk | Low | Resize volume to 100GB (+$0.02/hr) before starting |
| H100 spot unavailable | Low | Use H100 PCIe (cheaper, slightly slower) or A100 80GB |

---

## References

- **Repo**: [GAIR-NLP/daVinci-MagiHuman](https://github.com/GAIR-NLP/daVinci-MagiHuman)
- **Brainstorm**: [docs/brainstorms/2026-03-26-davinci-magihuman-experiment-brainstorm.md](../brainstorms/2026-03-26-davinci-magihuman-experiment-brainstorm.md)
- **OmniHuman concurrency gotcha**: [docs/solutions/integration-issues/byteplus-omnihuman-429-concurrency-limit-timeout.md](../solutions/integration-issues/byteplus-omnihuman-429-concurrency-limit-timeout.md)
- **FFmpeg stitching patterns**: [worker/pipeline/video.ts](../../worker/pipeline/video.ts)
- **A/V sync rules**: [docs/solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md](../solutions/integration-issues/av-sync-drift-ffmpeg-whisper-timing.md)
- **RunPod**: https://runpod.io
- **HuggingFace model**: `GAIR/daVinci-MagiHuman`
