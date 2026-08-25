# v0 Prompt: Mission Control UX Redesign

Paste everything below the line into v0.dev:

---

Build a multi-page desktop dashboard app called "Mission Control" — an AI agent-centric agency operations platform. This is a content production tool where internal operators manage 3-5 client workspaces, each with an AI agent that autonomously researches, generates, and publishes social media content. Operators supervise via dashboards and review content via feeds.

## Design System (MUST follow exactly)

### Colors
- **Primary (Red)**: `#FF3C51` (buttons, active states, badges, accents)
- **Primary Hover**: `#E7000B`
- **Secondary (Navy)**: `#12122E` (sidebar background, dark surfaces)
- **Navy Light**: `#1C1C47` (sidebar hover states, dark cards)
- **Navy Dark**: `#0A0A1F`
- **Background**: `#F5F6FC` (page background, light gray-blue)
- **Card Background**: `#FFFFFF`
- **Text Primary**: `#0A0A0A`
- **Text Secondary/Muted**: `#6A7282`
- **Border**: `rgba(0,0,0,0.1)`
- **Green (Success/Online)**: `#1A7F7F`
- **Yellow (Warning)**: `#FFD600`
- **Purple (Accent)**: `#7B3FF2`
- **Sidebar Border**: `#393B54`
- **Destructive**: `#D4163C`

### Typography
- **Headings (all h1-h6)**: `"Saira Semi Condensed", sans-serif` — weight 600-700, slightly condensed
- **Body text**: `"Montserrat", sans-serif` — weight 400-500
- **Small labels/meta**: Montserrat 500, `text-xs` (12px), `text-muted-foreground`
- **Import both from Google Fonts**

### Component Style
- **Border radius**: Cards `rounded-xl` (16px), Buttons/inputs `rounded-md` (6px), Badges `rounded-md`
- **Shadows**: Cards use `shadow-sm`, elevated cards use `shadow-md`
- **Buttons**: Primary = red bg white text, Secondary = navy bg white text, Ghost = transparent with hover
- **Active nav item**: Red background with white text and `shadow-lg shadow-[#FF3C51]/20`
- **Sidebar nav hover**: `bg-[#1C1C47]` with white text

---

## App Structure

Create a tabbed/routed layout with these pages. Use a shared sidebar + header shell. Include a page navigation mechanism (tabs or links) so I can click between all pages.

---

## PAGE 1: Sidebar + Header Shell (persistent across all pages)

### Sidebar (left, fixed, `w-[260px]`, navy `#12122E` background, full height)

**Top section:**
- Logo area: "A47" in bold red `#FF3C51` + "Media Workbench" in white, small "Content Studio" subtitle in `#6A7282`
- Below logo: thin border line `#393B54`

**Navigation (vertical list, `space-y-1.5`):**
1. ⚡ Mission Control (home — agent activity dashboard)
2. 📋 Content Feed (cross-workspace feed)

**Client Workspaces section (labeled "CLIENTS" in `text-[11px] uppercase tracking-widest text-[#6A7282]`):**
3. 🟢 Fashion Brand X (green dot = agent active)
4. 🟡 News Publisher Y (yellow dot = items awaiting review)
5. 🟢 Fast Food Chain Z (green dot = agent active)
6. 🔵 Fitness Brand W (blue dot = idle)
7. 🔴 Client D (red dot = failed)
8. `+ Add Client` button (ghost style, dashed border)

**Bottom section:**
- ⚙️ Settings
- ❓ Help (with a small card: "Need help? Chat with our support team" with a button)

**Active state**: Red `#FF3C51` background, white text, `rounded-lg`, subtle red glow shadow
**Hover state**: `#1C1C47` background, white text

### Header (top bar, white `#FFFFFF` bg, sticky, border-bottom)
- Left: Page title in Saira Semi Condensed `text-xl font-bold`
- Right: Row of metric pills:
  - ⚡ "245 Credits" (with lightning icon)
  - 📊 "23 Produced Today"
  - ✅ "12 Approved"
  - 📤 "8 Published"
- Far right: Bell icon (notification, with red badge "7") + User avatar circle `h-9 w-9`

---

## PAGE 2: Mission Control Dashboard (home page)

Header title: "Mission Control"

### Top row: 4 stat cards (equal width, horizontal)
Each card is white `bg-card rounded-xl shadow-sm p-6`:
1. **Produced Today**: Large number "23" in Saira Semi Condensed font-bold text-3xl, subtitle "content pieces" in muted text, small green "+12 vs yesterday" badge
2. **Pending Review**: "7" in amber/yellow, "items need attention", amber badge
3. **Auto-Approved**: "12" in green, "above 90% confidence", green badge
4. **Published**: "8" in primary red, "to social platforms", neutral badge

### Middle section: Two columns (60/40 split)

**Left column: "Needs Attention" card (full white card)**
- Card header: "⚠️ Needs Attention" with red badge showing count "7"
- List of attention items, each row has:
  - Client avatar/icon (colored circle with initial)
  - Client name in bold
  - Issue description in muted text
  - Time ago ("2h ago", "45m ago")
  - Action button ("Review" in outline style)
- Example items:
  1. 🟡 News Publisher Y — "5 items awaiting review (3 low-confidence)" — "45m ago" — [Review]
  2. 🔴 Client D — "Video generation failed — quota exceeded" — "2h ago" — [Retry]
  3. 🟡 Fashion Brand X — "1 post flagged — sensitive topic detected" — "1h ago" — [Review]
  4. 🟡 Fitness Brand W — "2 items below 70% confidence" — "3h ago" — [Review]

**Right column: "Agent Activity" card (full white card)**
- Card header: "🤖 Agent Activity" with "Live" green dot badge
- List of agents with real-time status:
  1. 🟢 **Fashion Brand X** — "Generating 3 IG carousels" — spinning loader icon — "Started 2m ago"
  2. 🟡 **News Publisher Y** — "Awaiting review (5 articles)" — pause icon — "Last active 45m ago"
  3. 🟢 **Fast Food Chain Z** — "Publishing to TikTok" — upload icon — "Started 30s ago"
  4. 🔵 **Fitness Brand W** — "Idle" — sleep icon — "Next run in 2h"
  5. 🔴 **Client D** — "Failed — BytePlus quota exceeded" — error icon — "Failed 2h ago"

### Bottom section: "Recent Content" horizontal scroll
- Horizontal row of content preview cards (5-6 visible)
- Each card: small thumbnail (placeholder gradient), format badge (e.g., "IG Carousel", "Video", "TikTok"), client name, confidence score badge (green/yellow/red), time
- Cards are `w-[200px]` with `rounded-lg` and subtle shadow

---

## PAGE 3: Client Workspace — Chat + Feed Split View (default workspace view)

Header title: "Fashion Brand X" with a subtitle "Client Workspace"

### Sub-navigation tabs below header:
- **Chat + Feed** (active, red underline)
- Content Library
- Brand Setup
- Automations
- Agent Config

### Two-panel layout (no gap, full height below tabs)

**Left panel: Agent Chat (38% width, white bg, border-right)**

Top: "🤖 Fashion Brand X Agent" header with green "Online" badge and "⋮" menu

Chat message area (scrollable, `bg-[#F5F6FC]` background):

1. **User message** (right-aligned, red `#FF3C51` bubble, white text, `rounded-2xl rounded-br-sm`):
   "Create 5 Instagram posts about our new spring collection launch. Focus on the floral patterns and include lifestyle shots."

2. **Agent message** (left-aligned, white bubble, dark text, `rounded-2xl rounded-bl-sm`):
   "I'll create 5 Instagram posts for the spring collection launch. Let me research current spring fashion trends and generate content matching your brand voice."

3. **Agent status message** (left-aligned, subtle card with icon):
   - 🔍 "Searching for trending spring fashion articles..." ✅
   - 📐 "Selecting angles for floral pattern content..." ✅
   - 🎨 "Generating storyboards..." ✅
   - ✏️ "Creating content (3 of 5 complete)..." ⏳ (with a progress bar at 60%)

4. **Agent message with content preview** (left-aligned, contains an embedded card):
   "Here are 3 posts ready for review. 2 more are being generated."
   - Embedded mini content cards (3 in a row):
     - Each has a gradient placeholder thumbnail, title "Spring Lookbook Vol. 1", format badge "IG Carousel", confidence "94%" in green
     - Small "View in Feed →" link

5. **Agent message** (left-aligned):
   "All 5 posts are ready! 3 were auto-approved (confidence > 90%). 2 need your review — they scored 72% and 78% due to new topic angles I haven't used before."

**Input area** (bottom, white bg, border-top, `p-4`):
- Text input: "Type a message to Fashion Brand X agent..." with paperclip (attach) and microphone icons
- Send button (red circle with white arrow)
- Small text below: "Agent can: search articles, generate content, schedule publishing, check status"

---

**Right panel: Content Feed (62% width, `bg-[#F5F6FC]`)**

Top bar: "Content Feed" title + Filter bar:
- Dropdown: "All Formats" (with options: IG Carousel, Video, TikTok, Audio, Text, Infographic)
- Dropdown: "All Statuses" (Draft, Pending Review, Approved, Published)
- Confidence range: "All Confidence" (with options: High 90%+, Medium 70-89%, Low <70%)
- Sort: "Newest First"
- Search icon

**Feed items** (scrollable list, each item is a white card `rounded-xl shadow-sm mb-3 p-4`):

**Item 1** — Auto-approved:
- Left: Gradient placeholder thumbnail `w-24 h-24 rounded-lg`
- Center content:
  - Row: Format badge "IG Carousel" (small navy badge) + "Spring Lookbook Vol. 1" (Saira Semi Condensed, bold)
  - Row: "5 slides featuring floral pattern designs with lifestyle photography" (muted text, `text-sm`)
  - Row: "Generated 12m ago" (tiny muted text)
- Right side (vertical stack):
  - Green confidence badge: "✅ 94%" with "Auto-approved" text below
  - "Scheduled: Mar 17, 10:00 AM" in small muted text
  - Row of action buttons: [Preview] [Edit] [Publish] — small outline buttons

**Item 2** — Needs review (highlighted):
- Same layout but with amber/yellow left border (3px solid `#FFD600`)
- Confidence: "⚠️ 72%" in amber badge with "Review needed" below
- Action buttons: [Approve ✓] [Edit ✏️] [Reject ✕] [Regenerate 🔄] — Approve is primary red

**Item 3** — Video (processing):
- Format badge: "Video" in purple
- Title: "Behind the Scenes: Spring Shoot"
- Status: "🎬 Smart Assembly Ready" in purple badge
- Action buttons: [Preview Assembly] [Edit Scenes] — purple outline

**Item 4** — Rejected:
- Faded/muted styling, strikethrough on title
- Red confidence: "❌ 58%" with "Rejected — Off-brand tone" below
- "Rejected by Sarah, 2h ago" in small red text

**Item 5** — Published:
- Green left border
- "✅ Published to Instagram, TikTok" with platform icons
- "Mar 16, 2:30 PM" timestamp
- Engagement: "124 likes, 23 comments" in green text

**Pagination**: "Showing 1-20 of 47 items" with "Load more" button at bottom

---

## PAGE 4: Content Library (within workspace, different tab)

Header title: "Fashion Brand X" with subtitle "Content Library"
Same sub-nav tabs but "Content Library" is now active.

### Top section: Search + filters
- Large search input: "Search content by title, topic, or keywords..."
- Filter row: Format chips (All, Carousel, Video, Audio, Text, Infographic — toggleable, red when active) + Date range picker + Status filter

### Grid of content cards (3 columns)
Each card is `rounded-xl shadow-sm bg-card`:
- Large gradient placeholder image area (16:9 aspect ratio)
- Below image:
  - Format badge + Status badge (side by side)
  - Title in bold
  - "5 slides • Generated Mar 16" in muted text
  - Confidence score bar (horizontal bar, filled to %, colored green/amber/red)
  - Bottom row: [Preview] [Download] [Share] mini icon buttons

Show 9 cards (3x3 grid) with mixed formats and statuses.

Bottom: "Showing 9 of 47 items" + pagination

---

## PAGE 5: Brand Setup (within workspace)

Header title: "Fashion Brand X" with subtitle "Brand Setup"
Same sub-nav tabs but "Brand Setup" is now active.

### Three-column layout (equal width)

**Column 1: House Lens (Brand Voice)**
White card with:
- Header: "🏠 House Lens" with [Edit] button
- Avatar: Large circle with "FBX" initials on navy background
- Fields displayed as label+value pairs:
  - **Brand Name**: Fashion Brand X
  - **Industry**: Fashion & Lifestyle
  - **Audience**: Women 25-45, urban professionals
  - **Tone**: Confident, aspirational, warm
  - **Topics**: Spring fashion, sustainable clothing, lifestyle, work-from-home style
  - **Banned Words**: cheap, discount, budget, fast fashion
- Bottom: "Last updated 3 days ago"

**Column 2: Brand Kit**
White card with:
- Header: "🎨 Brand Kit" with [Edit] button
- **Colors section**: Row of 5 color circles with hex labels (#FF3C51, #12122E, #F5F6FC, #1A7F7F, #FFD600)
- **Logo**: Placeholder logo image (square, rounded)
- **Fonts section**: "Primary: Playfair Display" / "Secondary: Open Sans"
- **Guidelines**: "Premium brand. No stock photo aesthetics. Prefer real lifestyle imagery." (truncated with "Show more" link)

**Column 3: Connected Accounts**
White card with:
- Header: "🔗 Connected Accounts" with [+ Connect] button
- List of social platforms:
  - ✅ Instagram — @fashionbrandx — "Connected" green badge
  - ✅ TikTok — @fashionbrandx — "Connected" green badge
  - ✅ Facebook — Fashion Brand X — "Connected" green badge
  - ⚪ LinkedIn — "Not connected" — [Connect] button
  - ⚪ YouTube — "Not connected" — [Connect] button
  - ⚪ X/Twitter — "Not connected" — [Connect] button

### Bottom section: Brand Documents
White card spanning full width:
- Header: "📄 Brand Documents (RAG Knowledge Base)" with [Upload] button
- Table/list of documents:
  - "Brand Guidelines 2026.pdf" — 2.4 MB — Uploaded Mar 1 — [View] [Delete]
  - "Tone of Voice Guide.docx" — 540 KB — Uploaded Feb 28 — [View] [Delete]
  - "Product Catalog Spring 2026.pdf" — 8.1 MB — Uploaded Mar 15 — [View] [Delete]
- "3 documents • 11.04 MB total" footer

---

## PAGE 6: Automations (within workspace)

Header title: "Fashion Brand X" with subtitle "Automations"
Same sub-nav tabs but "Automations" is now active.

### Top: [+ New Automation] primary red button

### List of automation cards (vertical stack):
Each card is white `rounded-xl shadow-sm p-5`:

**Automation 1** (active):
- Left: Toggle switch (ON, red `#FF3C51`)
- Icon: 📅 in navy circle
- Title: "Daily Trending Posts" (bold, Saira Semi Condensed)
- Description: "Generate 3 carousel posts from trending fashion articles every weekday at 9:00 AM"
- Tags row: `Fashion` `Trending` `Carousel` (small outline badges)
- Stats: "Last run: Today 9:00 AM" + "Produced: 127 items" + "Auto-approved: 89%"
- Right: [Edit] [Run Now] buttons + "⋮" more menu

**Automation 2** (active):
- Title: "Weekly Video Roundup"
- Description: "Create 2 video scripts summarizing top fashion news every Monday at 8:00 AM"
- Tags: `Fashion` `Video` `Weekly`
- Stats: "Last run: Mar 14" + "Produced: 12 items" + "Auto-approved: 75%"

**Automation 3** (paused):
- Toggle OFF (gray)
- Title: "Instagram Stories — Daily" (with "Paused" gray badge)
- Description: "Generate Instagram story content from latest articles"
- Muted/faded styling

**Automation 4** (active):
- Title: "TikTok Trend Scanner"
- Description: "Monitor trending topics and auto-generate short video scripts when relevance score > 80%"
- Tags: `TikTok` `Trending` `Video`

---

## PAGE 7: Agent Config (within workspace)

Header title: "Fashion Brand X" with subtitle "Agent Configuration"
Same sub-nav tabs but "Agent Config" is now active.

### Two-column layout (50/50)

**Left column: Autonomy Settings**
White card with:
- Header: "🤖 Autonomy Level"
- **Auto-Approve Threshold** slider: Value "90" with label "90% — Content above this score is auto-approved"
  - Visual: Horizontal slider with red fill, green zone (90-100), amber zone (70-89), red zone (0-69)
- **Review Threshold** slider: Value "70" with label "70% — Content below this is held as draft"
- **Auto-Publish**: Toggle switch (OFF) with description "Automatically publish auto-approved content to connected platforms"
  - Warning text when toggled: "⚠️ Shadow mode active for first 30 days — content will be auto-approved but not published"
- **Daily Token Budget**: Number input "100,000" with label "Maximum tokens the agent can consume per day"
- **Max Concurrent Tasks**: Number input "5"

**Right column: Capabilities**
White card with:
- Header: "🛠️ Enabled Tools"
- Checklist of tools (each with toggle switch):
  - ✅ Search Articles — "Find trending articles relevant to this client"
  - ✅ Select Angle — "Choose content angles from articles"
  - ✅ Generate Storyboard — "Create storyboards from angles"
  - ✅ Generate Content — "Produce final content from storyboards"
  - ✅ Search Content Library — "Search past content"
  - ☐ Schedule Publish — "Schedule content for publishing" (off)
  - ☐ Store Memory — "Save learned preferences" (off)
  - ☐ Recall Memory — "Retrieve client preferences" (off)

### Bottom section: Custom Instructions
Full-width white card:
- Header: "📝 Custom Instructions" with character count "234/500"
- Textarea with example text: "Always prioritize sustainable fashion angles. Use lifestyle photography references over studio shots. Avoid mentioning competitor brands. When generating carousels, prefer 5-slide format over 4-slide. Include trending hashtags relevant to the US market."
- [Save Changes] primary button

---

## PAGE 8: Video Smart Assembly (accessed from content feed video item)

Header title: "Behind the Scenes: Spring Shoot" with subtitle "Smart Video Assembly"
Breadcrumb: "Fashion Brand X > Content Feed > Video Assembly"
Back arrow to return to workspace.

### Top bar:
- Video title + "🎬 6 scenes • 1:24 duration" info
- Status: "Ready for Review" amber badge
- [Re-render All] secondary button + [Export ZIP] outline button + [Approve & Publish] primary red button

### Main area: Scene strip (horizontal, scrollable)
Row of 6 scene cards side-by-side (`w-[240px]` each):

Each scene card (`rounded-xl shadow-sm bg-card`):
- **Top**: Large video thumbnail placeholder (16:9, gradient bg with play icon overlay)
- **Scene number**: "Scene 1" label with duration "0:00 - 0:12"
- **Description**: "Brand intro with logo animation and spring flowers" (small text, 2 lines)
- **Caption**: "🎤 Welcome to our Spring 2026 collection..." (italic, muted)
- **Action buttons row**: [▶ Preview] [🔄 Swap] [🗑 Remove]

Scene cards should show variety:
- Scene 1: "Brand Intro" — 12s
- Scene 2: "Floral Pattern Close-up" — 15s — has a green checkmark overlay
- Scene 3: "Model Walk" — 18s
- Scene 4: "Behind the Scenes" — 14s — has amber "⚠️ Low confidence" badge
- Scene 5: "Product Details" — 13s
- Scene 6: "Outro + CTA" — 12s

### Bottom section: Full preview + timeline
**Left (60%)**: Large video preview area (16:9, dark bg with centered play button, timeline scrubber below)
**Right (40%)**: Scene details panel:
- "Scene 4: Behind the Scenes" header
- Duration: "0:45 - 0:59 (14s)"
- Caption text (editable textarea)
- "Confidence: 67%" amber badge
- "Reason: New scene type, no historical data"
- [Regenerate Scene] [Swap with Upload] [Edit Caption] buttons stacked vertically

---

## Important Notes

1. All pages must be navigable — clicking sidebar items or tabs should switch between pages
2. Use realistic placeholder content throughout — real brand names, actual descriptions, plausible numbers
3. Every card and interactive element should look clickable with hover states
4. The sidebar should be consistent and visible on every page
5. Use the exact color values specified — no generic grays or blues
6. Heading font (Saira Semi Condensed) should feel distinctly different from body (Montserrat)
7. The overall feel should be: professional, premium, data-dense but organized, agency operations tool — NOT a consumer SaaS
8. Use subtle animations: hover lifts on cards, smooth transitions between pages
9. Status dots (green/yellow/blue/red) should be small `w-2 h-2` circles with matching colored glow
10. Confidence scores should use traffic light coloring: green (90%+), amber (70-89%), red (<70%)
