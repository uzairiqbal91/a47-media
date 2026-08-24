# GitHub Token Setup — Manifest Fetch (Vercel Build)

## Why We Need This Token

The A47 website's build process (`npm run prebuild`) fetches `templates/manifest.json` from the **private** GitHub repo `S-W-Leong/a47-10x-team-plugins`. This manifest tells the website which video templates exist (Weekly Replay, Daily Highlight, etc.), what inputs they need, and where to download the AE template files.

GitHub blocks unauthenticated access to private repo files. Without a token, the build falls back to a stale committed snapshot — templates won't auto-update when the manifest changes.

**The token is:**
- Server-side only (never exposed to browsers)
- Used once per build (during the `prebuild` step)
- Read-only — can only read file contents, cannot write, push, or modify anything
- Scoped to one repo only

## Step-by-Step: Generate the Token

**Who should do this:** The owner of the GitHub repo (`S-W-Leong`), since fine-grained tokens can only be created by the account that owns the repo.

### Step 1: Go to Token Settings

1. Log in to GitHub as **S-W-Leong**
2. Click your **profile picture** (top right) → **Settings**
3. Scroll down in the left sidebar → **Developer settings** (at the very bottom)
4. Click **Personal access tokens** → **Fine-grained tokens**
5. Click **Generate new token**

### Step 2: Configure the Token

Fill in these fields:

| Field | Value |
|-------|-------|
| **Token name** | `vercel-manifest-read` |
| **Expiration** | 90 days (or custom — max 1 year) |
| **Description** | Read-only access for A47 website to fetch templates/manifest.json at build time |
| **Resource owner** | `S-W-Leong` |
| **Repository access** | Select **"Only select repositories"** → choose **`a47-10x-team-plugins`** |

### Step 3: Set Permissions

Under **Repository permissions**, set:

| Permission | Access level |
|-----------|-------------|
| **Contents** | **Read-only** |

Leave everything else as **No access** (the defaults). We only need to read file contents.

### Step 4: Generate

1. Click **Generate token**
2. **Copy the token immediately** — it starts with `github_pat_` and won't be shown again
3. Store it somewhere safe temporarily (you'll paste it into Vercel next)

## Step-by-Step: Add Token to Vercel

**Who should do this:** Anyone with admin access to the Vercel project.

1. Go to [Vercel Dashboard](https://vercel.com/a47-media/a47-newsroom-platform-andre)
2. Click **Settings** → **Environment Variables**
3. Add a new variable:

| Field | Value |
|-------|-------|
| **Name** | `GITHUB_TOKEN` |
| **Value** | *(paste the token from Step 4 above)* |
| **Environments** | Check **Production**, **Preview**, and **Development** |

4. Click **Save**

## Verification

After adding the token, trigger a new deployment (push any change or click "Redeploy" in Vercel). Check the build logs for:

```
[fetch-manifest] Fetching manifest from GitHub API... (authenticated)
[fetch-manifest] Written 2 templates to .../manifest-data.ts
```

If you see this, the token is working. If you see the fallback warning, the token is missing or invalid.

## Token Renewal

Fine-grained tokens expire. Set a calendar reminder for the expiry date. To renew:

1. Go to GitHub → Settings → Developer settings → Fine-grained tokens
2. Click the expired token → **Regenerate**
3. Update the value in Vercel env vars

If the token expires before renewal, builds still succeed — they just use the last committed `manifest-data.ts` as fallback. No outage, just stale template data until renewed.
