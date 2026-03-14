# Google OAuth Verification — Response to Rejection

Use this when replying to the OAuth verification team's email. Replace placeholders if needed (app name, support email).

---

## 1. How the scopes will be used (under 750 words — paste in your email reply)

**Application:** A47 Media Workbench  
**Project ID:** alpine-proton-484109-i9

Our application is a content automation platform for publishers and creators. Users turn articles into short-form video (and other formats) inside the app, then publish that content to their own social channels. We request two YouTube Data API scopes so that users can connect their YouTube account and upload only the videos they choose to publish from our platform.

---

**Scope: `https://www.googleapis.com/auth/youtube.upload`**

This scope is required to upload videos to the user’s YouTube channel on their behalf. Inside our app, after a video has been generated, the user sees a “Post to YouTube” option. When they click it, they are shown a form to set the video title, description, tags, and privacy (public, unlisted, or private). On submit, our backend calls the YouTube Data API `videos.insert` endpoint with the video file (stored in our infrastructure), the snippet metadata (title, description, tags), and the status (privacy). The API returns the new video ID and we display the YouTube watch URL to the user. Without the `youtube.upload` scope we cannot perform this upload; the user would have to download the video and upload it manually in YouTube Studio.

We use this scope only when the user explicitly triggers “Post to YouTube” for a specific piece of content. We do not upload videos in the background or without user action.

---

**Scope: `https://www.googleapis.com/auth/youtube.readonly`**

This scope is used for a single, narrow purpose: before we call `videos.insert`, we verify that the authenticated Google account has at least one YouTube channel. We do this by calling the YouTube Data API `channels.list` with `part: ["id"]` and `mine: true`. We do not request or store channel title, subscriber count, or any other channel or video metadata.

If the response indicates the account has no channel, we do not attempt the upload. Instead we return a clear error to the user: “Your Google account doesn’t have a YouTube channel. Create one at youtube.com before posting.” This avoids a failed upload and gives the user actionable next steps. We do not use `youtube.readonly` to list the user’s videos, playlists, or comments; the only read operation we perform is this channel-existence check immediately before an upload the user has requested.

---

**Summary**

We request only these two scopes. `youtube.upload` is used to upload the specific video the user has chosen to publish, with metadata they provide in our UI. `youtube.readonly` is used only to confirm the account has a YouTube channel via `channels.list` with minimal parts before each upload. No other YouTube data is read, stored, or displayed. Users connect YouTube once in Settings → Integrations via the standard Google OAuth consent screen and can disconnect at any time; we do not use the tokens for any purpose other than the flows described above.

---

## 2. Detailed scope justification (alternative bullet form)

**Application name:** A47 Media Workbench (or your exact app name from Cloud Console)  
**Project ID:** alpine-proton-484109-i9  
**Use case:** Content creators and publishers use our app to turn articles into short-form video and then publish those videos directly to their YouTube channel.

### Scope 1: `https://www.googleapis.com/auth/youtube.upload`

**Why we need it:** Our app lets users upload videos they create inside the app to their YouTube channel. When a user chooses "Post to YouTube" for a generated video, we call the YouTube Data API `videos.insert` endpoint to upload the video file and set title, description, tags, and privacy (public/unlisted/private). Without this scope we cannot upload on the user’s behalf.

**Example in product:** On the content output screen, the user clicks "Post to YouTube", enters title/description/tags in our modal, and we upload the video to their channel and show them the new video URL.

---

### Scope 2: `https://www.googleapis.com/auth/youtube.readonly`

**Why we need it:** Before we attempt an upload, we need to confirm that the user’s Google account has a YouTube channel. We call the YouTube Data API `channels.list` with `mine: true` and `part: ["id"]` to check that at least one channel exists. If the account has no channel, we show a clear error asking them to create one at youtube.com instead of starting an upload that would fail. This scope is used only for this pre-check and for no other read operations.

**Example in product:** When the user clicks "Post to YouTube", we first run this check; if they have no channel we return the message: "Your Google account doesn't have a YouTube channel. Create one at youtube.com before posting."

---

We request only these two YouTube scopes. We do not access the user’s video list, playlists, or other YouTube data beyond verifying that a channel exists and uploading the specific video the user has chosen to publish.

---

## 3. Demo video — OAuth workflow (what to show)

Google said: *"Your demo video does not show the OAuth consent screen workflow."*

The video **must** include the **Google OAuth consent screen** (the screen where the user sees requested permissions and clicks "Allow" or "Continue"). Record the following flow clearly:

### Steps to record

1. **Start in your app (logged in)**  
   - Open your app (e.g. `https://your-domain.com`).  
   - Be logged in as a test user.

2. **Go to Settings → Integrations**  
   - Navigate to **Dashboard → Settings**.  
   - Open the **Integrations** (or "Connected accounts") tab.

3. **Start YouTube connection**  
   - Find the **YouTube** card.  
   - Click **Connect YouTube** (or equivalent).  
   - The app should redirect you to **accounts.google.com**.

4. **Show the OAuth consent screen**  
   - **Critical:** The camera/screen must clearly show:
     - The **Google account chooser** (if shown).
     - The **Google OAuth consent screen** that lists the permissions (e.g. "View your YouTube account" and "Manage your YouTube videos" or the exact wording Google shows for `youtube.readonly` and `youtube.upload`).
     - You (or the tester) **clicking "Allow" or "Continue"** to grant access.
   - Do **not** cut or hide this screen; Google needs to see that users are shown the consent screen and can approve or deny.

5. **Return to your app**  
   - After granting, the user is redirected back to your app (e.g. `/dashboard/settings/youtube-callback` or similar).  
   - Show the success state (e.g. "YouTube Connected" or a checkmark on the YouTube integration).

6. **Optional but helpful**  
   - Briefly show the **usage** of the granted scope: e.g. open a generated video in your app and click "Post to YouTube" so reviewers see that the permission is used for uploading as described.

### Technical checklist for the video

- [ ] Consent screen is **visible and readable** (not blurred or skipped).
- [ ] The **URL bar or page** shows it’s a Google domain (e.g. `accounts.google.com`) during consent.
- [ ] The **click on Allow/Continue** is visible.
- [ ] Redirect back to your app and the "connected" state are shown.
- [ ] Audio or captions can briefly state: "User connects YouTube via Google OAuth consent screen, then returns to the app."

### Where to host the video

- Upload to **YouTube** (unlisted is fine) or **Google Drive** (shareable link with "Anyone with the link can view").
- In your email reply, include: **"Demo video showing the OAuth consent screen workflow: [paste link here]"**.

---

## 4. Email reply template

You can send something like this (customize bracketed parts):

```
Subject: Re: OAuth verification — Project 968990307364 (alpine-proton-484109-i9)

Hello,

Thank you for your feedback. Please find below the requested information.

———
1. DETAILED SCOPE JUSTIFICATION
———
[Paste the "How the scopes will be used" section from Section 1 above.]

———
2. DEMO VIDEO — OAUTH CONSENT SCREEN WORKFLOW
———
Demo video link: [YOUR VIDEO URL]

The video shows:
- User opening Settings → Integrations and clicking "Connect YouTube"
- Redirect to Google and the OAuth consent screen with the requested permissions clearly visible
- User clicking Allow/Continue
- Redirect back to our app and the "YouTube Connected" confirmation

We are happy to provide any further details or a new recording if needed.

Best regards,
[Your name]
```

---

## 5. Optional: Update Cloud Console justification text

In **Google Cloud Console → APIs & Services → OAuth consent screen**, in the section where you describe your app and scopes, you can add a short justification that matches the above, for example:

- **youtube.upload:** "Used to upload videos created in our app to the user’s YouTube channel when they choose 'Post to YouTube'."
- **youtube.readonly:** "Used to verify the user has a YouTube channel before upload (channels.list with mine: true); we do not read or list the user’s videos or playlists."

This keeps the in-console text aligned with what you send in the email and can speed up future reviews.
