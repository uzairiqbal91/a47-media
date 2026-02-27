# Publisher Lens - User Journey Flows

## Document Overview

This document maps the complete user journey through Publisher Lens, covering two primary personas and all major workflows.

---

## 1. Persona Definitions

### Persona A: Content Editor (Maya)

**Profile**
- 32-year-old digital content editor at a mid-size news publication
- Manages content across 4 platforms (website, Twitter/X, Instagram, TikTok)
- Produces 15-20 pieces of content daily
- Must maintain publication's established voice
- Tech-savvy but values efficiency over complexity

**Goals**
- Transform breaking news into multi-format content quickly
- Maintain consistent brand voice across all outputs
- Achieve high engagement without sacrificing quality

**Pain Points**
- Spending 2+ hours per story for multi-format adaptation
- Voice consistency suffers when rushing
- Can't keep up with competitor content velocity

---

### Persona B: Independent Creator (Alex)

**Profile**
- 28-year-old solo content creator covering tech and finance
- Building personal brand across YouTube, Twitter, Instagram
- Produces 5-10 pieces daily
- Highly authentic voice is their key differentiator
- Bootstrapped, cost-conscious

**Goals**
- Rapid content production without losing authenticity
- Stand out in crowded creator space
- Scale output without hiring team

**Pain Points**
- Every piece takes too long to produce
- Hard to maintain quality at volume
- Missing trending moments due to production time

---

## 2. First-Time User Journey

### 2.1 Discovery & Signup

```
┌─────────────────────────────────────────────────────────────────┐
│ LANDING PAGE (/)                                                │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  "Transform News Into Your Content"                         ││
│ │                                                             ││
│ │  Hero section explaining value proposition                  ││
│ │  Feature highlights: Lens, Multi-format, Speed              ││
│ │                                                             ││
│ │  [Get Started Free]  [Login]                                ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ User clicks "Get Started Free"                                  │
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ SIGN UP (/auth/sign-up)                                         │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Create Your Account                                        ││
│ │                                                             ││
│ │  Email: [_____________________]                             ││
│ │  Password: [_____________________]                          ││
│ │                                                             ││
│ │  [Create Account]                                           ││
│ │                                                             ││
│ │  Already have an account? Login                             ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ User submits form                                               │
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ CONFIRMATION (/auth/sign-up-success)                            │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Check Your Email                                           ││
│ │                                                             ││
│ │  We've sent a confirmation link to your email.              ││
│ │  Click the link to activate your account.                   ││
│ │                                                             ││
│ │  [Resend Email]  [Back to Login]                            ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ User clicks email link → Redirected to login                    │
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ LOGIN (/auth/login)                                             │
│                                                                 │
│ User enters credentials → Redirected to /articles               │
└─────────────────────────────────────────────────────────────────┘
```

---

### 2.2 Onboarding: Creating First Lens

```
┌─────────────────────────────────────────────────────────────────┐
│ ARTICLES PAGE (/articles) - First Visit                         │
│                                                                 │
│ User sees news articles but notices they need a Lens to create  │
│ content. Navigates to Lens tab.                                 │
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ LENS LIST (/lens) - Empty State                                 │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Your House Lenses                                          ││
│ │                                                             ││
│ │  ┌─────────────────────────────────────────────────────┐   ││
│ │  │                                                     │   ││
│ │  │   No lenses yet                                     │   ││
│ │  │                                                     │   ││
│ │  │   Create your first House Lens to start            │   ││
│ │  │   generating content in your unique voice.          │   ││
│ │  │                                                     │   ││
│ │  │   [Create Your First Lens]                          │   ││
│ │  │                                                     │   ││
│ │  └─────────────────────────────────────────────────────┘   ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ User clicks "Create Your First Lens"                            │
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ NEW LENS (/lens/new) - Choose Method                            │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Create Your House Lens                                     ││
│ │                                                             ││
│ │  Choose how you'd like to define your voice:                ││
│ │                                                             ││
│ │  ┌────────────────────┐  ┌────────────────────┐            ││
│ │  │ Q&A Wizard         │  │ Seed from Samples  │            ││
│ │  │                    │  │                    │            ││
│ │  │ Answer questions   │  │ Paste 3-10 of your │            ││
│ │  │ about your brand   │  │ best content pieces│            ││
│ │  │ voice and style    │  │ for AI analysis    │            ││
│ │  │                    │  │                    │            ││
│ │  │ Best for: New      │  │ Best for: Existing │            ││
│ │  │ publications       │  │ creators           │            ││
│ │  │                    │  │                    │            ││
│ │  │ [Start Wizard]     │  │ [Upload Samples]   │            ││
│ │  └────────────────────┘  └────────────────────┘            ││
│ └─────────────────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────────────────┘
```

#### Path A: Q&A Wizard

```
┌─────────────────────────────────────────────────────────────────┐
│ Q&A WIZARD (/lens/wizard)                                       │
│                                                                 │
│ Progress: [====|------|------|------|------|------] 1/6         │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Theme 1: Identity & Mission                                ││
│ │                                                             ││
│ │  Q1: What is your publication/brand name?                   ││
│ │  [_____________________]                                    ││
│ │                                                             ││
│ │  Q2: In one sentence, what's your mission?                  ││
│ │  [_____________________]                                    ││
│ │                                                             ││
│ │  Q3: What topics do you primarily cover?                    ││
│ │  [_____________________]                                    ││
│ │                                                             ││
│ │  [Back]                              [Continue to Theme 2]  ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ User completes all 6 themes (Identity, Audience, Voice,         │
│ Editorial, Values, Differentiation)                             │
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ GENERATING LENS                                                 │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │                                                             ││
│ │  Creating your House Lens...                                ││
│ │                                                             ││
│ │  [████████████░░░░░░░░] Analyzing your responses            ││
│ │                                                             ││
│ └─────────────────────────────────────────────────────────────┘│
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ LENS CREATED - Redirect to /lens/[id]                           │
│                                                                 │
│ User can now review and edit their lens in rich text editor     │
└─────────────────────────────────────────────────────────────────┘
```

#### Path B: Seed from Samples

```
┌─────────────────────────────────────────────────────────────────┐
│ SEED FROM SAMPLES (/lens/seed)                                  │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Paste Your Best Content                                    ││
│ │                                                             ││
│ │  Add 3-10 samples of your existing content. Our AI will     ││
│ │  analyze them to understand your unique voice.              ││
│ │                                                             ││
│ │  Sample 1:                                                  ││
│ │  ┌───────────────────────────────────────────────────────┐ ││
│ │  │ [Paste your content here...]                          │ ││
│ │  └───────────────────────────────────────────────────────┘ ││
│ │  [+ Add Another Sample] (3/10)                             ││
│ │                                                             ││
│ │  Tips:                                                      ││
│ │  - Include your best performing pieces                      ││
│ │  - Mix different formats if possible                        ││
│ │  - Include pieces that "sound like you"                     ││
│ │                                                             ││
│ │  [Generate Lens from Samples]                               ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ AI analyzes samples → Creates lens → Redirects to /lens/[id]    │
└─────────────────────────────────────────────────────────────────┘
```

---

## 3. Core Workflow: Creating Content

### 3.1 Article Discovery

```
┌─────────────────────────────────────────────────────────────────┐
│ ARTICLES (/articles)                                            │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Today's News                                               ││
│ │  Showing articles from last 24 hours                        ││
│ │                                                             ││
│ │  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐           ││
│ │  │ 🔥 HIGH     │ │ 📈 Trending │ │             │           ││
│ │  │ VIRAL       │ │             │ │             │           ││
│ │  │ POTENTIAL   │ │ Tech Giants │ │ Climate     │           ││
│ │  │             │ │ Report Q4   │ │ Summit      │           ││
│ │  │ Breaking:   │ │ Earnings    │ │ Updates     │           ││
│ │  │ Major       │ │             │ │             │           ││
│ │  │ Announce... │ │ Finance     │ │ Politics    │           ││
│ │  │             │ │ 22-Jan-2026 │ │ 22-Jan-2026 │           ││
│ │  │ Technology  │ │             │ │             │           ││
│ │  │ 22-Jan-2026 │ │ ✓ 1,200    │ │ ✓ 890      │           ││
│ │  │ ✓ 2,500    │ │   words     │ │   words     │           ││
│ │  │   words     │ └─────────────┘ └─────────────┘           ││
│ │  └─────────────┘                                           ││
│ │                                                             ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ Maya sees "HIGH VIRAL POTENTIAL" badge on breaking news.        │
│ Clicks the card to view details.                                │
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ ARTICLE DETAIL (/articles/[id])                                 │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Breaking: Major Tech Company Announces...                  ││
│ │                                                             ││
│ │  [Context & Sources]  [Article Research]                    ││
│ │  ───────────────────────────────────────                    ││
│ │                                                             ││
│ │  Summary:                                                   ││
│ │  In a surprise move today, the company revealed...          ││
│ │                                                             ││
│ │  Sources:                                                   ││
│ │  • Reuters - Official announcement                          ││
│ │  • TechCrunch - Industry analysis                           ││
│ │  • Company Blog - Press release                             ││
│ │                                                             ││
│ │  [Create Content from This Article]                         ││
│ │                                                             ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ Maya clicks "Create Content from This Article"                  │
│ → Redirected to /create with article pre-selected               │
└─────────────────────────────────────────────────────────────────┘
```

---

### 3.2 Storyboard Creation (7-Step Wizard)

```
┌─────────────────────────────────────────────────────────────────┐
│ CREATE WIZARD (/create)                                         │
│                                                                 │
│ Progress: [1]─[2]─[3]─[4]─[5]─[6]─[7]                          │
│           ●   ○   ○   ○   ○   ○   ○                            │
│                                                                 │
│ ═══════════════════════════════════════════════════════════════│
│ STEP 1: SELECT ARTICLE                                          │
│ ═══════════════════════════════════════════════════════════════│
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Selected Article:                                          ││
│ │  ┌─────────────────────────────────────────────────────┐   ││
│ │  │ Breaking: Major Tech Company Announces...       [X] │   ││
│ │  │ Technology • Global • 22-Jan-2026 • 2,500 words     │   ││
│ │  └─────────────────────────────────────────────────────┘   ││
│ │                                                             ││
│ │  [Back]                                         [Continue]  ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ (If no article selected: "Select Article" button shown)         │
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ STEP 2: SELECT LENS                                             │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Choose Your Voice                                          ││
│ │                                                             ││
│ │  ○ TechPulse Daily Voice                                    ││
│ │    Sharp, conversational, insider perspective               ││
│ │                                                             ││
│ │  ● Breaking News Voice                                      ││
│ │    Urgent, factual, authoritative                           ││
│ │                                                             ││
│ │  ○ Weekend Features Voice                                   ││
│ │    Thoughtful, narrative, exploratory                       ││
│ │                                                             ││
│ │  [Back]                                         [Continue]  ││
│ └─────────────────────────────────────────────────────────────┘│
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ STEP 3: SELECT FORMAT                                           │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Choose Output Format                                       ││
│ │                                                             ││
│ │  [Video ▼]  [Audio]  [Text]  [Graphic]                     ││
│ │                                                             ││
│ │  Video Specifications:                                      ││
│ │                                                             ││
│ │  ○ 30-second video                                          ││
│ │    Ultra-short, TikTok/Reels optimized                      ││
│ │                                                             ││
│ │  ● 60-90 second video                                       ││
│ │    Standard short-form, vertical 9:16                       ││
│ │                                                             ││
│ │  ○ 1-3 minute video                                         ││
│ │    Medium-form explainer                                    ││
│ │                                                             ││
│ │  ○ Long-form video (>3 min)                                 ││
│ │    In-depth coverage, horizontal 16:9                       ││
│ │                                                             ││
│ │  [Back]                                         [Continue]  ││
│ └─────────────────────────────────────────────────────────────┘│
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ STEP 4: GENERATE & SELECT ANGLE                                 │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Generating angles...                                       ││
│ │  [████████████████░░░░]                                     ││
│ └─────────────────────────────────────────────────────────────┘│
│                                    ↓                            │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Choose Your Angle                                          ││
│ │                                                             ││
│ │  ● The Power Play                                           ││
│ │    "This move reveals a calculated strategy to dominate     ││
│ │     the emerging AI market before competitors can react."   ││
│ │    [Provocative] [Medium Risk]                              ││
│ │                                                             ││
│ │  ○ The Underdog Story                                       ││
│ │    "Against all odds, this decision marks a turning point   ││
│ │     that could reshape the entire industry landscape."      ││
│ │    [Narrative] [Low Risk]                                   ││
│ │                                                             ││
│ │  ○ The Numbers Don't Lie                                    ││
│ │    "Behind the headlines, the financial data tells a        ││
│ │     compelling story that most analysts are missing."       ││
│ │    [Data-Driven] [Low Risk]                                 ││
│ │                                                             ││
│ │  [Regenerate Angles]                                        ││
│ │                                                             ││
│ │  [Back]                                         [Continue]  ││
│ └─────────────────────────────────────────────────────────────┘│
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ STEP 5: SELECT STYLE                                            │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Choose Narrative Style                                     ││
│ │                                                             ││
│ │  Recommended for "The Power Play" angle:                    ││
│ │                                                             ││
│ │  ● Hero Arc                                    95% fit      ││
│ │    Protagonist faces challenge, overcomes, transforms       ││
│ │                                                             ││
│ │  ○ Countdown                                   88% fit      ││
│ │    Building urgency toward pivotal moment                   ││
│ │                                                             ││
│ │  ○ Myth Buster                                 82% fit      ││
│ │    Challenge assumptions, reveal hidden truth               ││
│ │                                                             ││
│ │  [Show All 9 Styles]                                        ││
│ │                                                             ││
│ │  [Back]                                         [Continue]  ││
│ └─────────────────────────────────────────────────────────────┘│
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ STEP 6: REVIEW STORYBOARD                                       │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Your Storyboard                                            ││
│ │                                                             ││
│ │  Narrative Strategy:                                        ││
│ │  "Open with provocative claim, build evidence through       ││
│ │   three key data points, close with implications."          ││
│ │                                                             ││
│ │  ──────────── Visual Timeline ────────────                  ││
│ │                                                             ││
│ │  ● HOOK (0:00-0:05)                                         ││
│ │  │ "What if I told you this announcement changes            ││
│ │  │  everything we thought we knew about tech?"              ││
│ │  │                                                          ││
│ │  ● BEAT 1: The Setup (0:05-0:20)                            ││
│ │  │ Establish the context and stakes                         ││
│ │  │                                                          ││
│ │  ● BEAT 2: The Evidence (0:20-0:45)                         ││
│ │  │ Three supporting data points                             ││
│ │  │                                                          ││
│ │  ● BEAT 3: The Twist (0:45-0:60)                            ││
│ │  │ Reveal what others are missing                           ││
│ │  │                                                          ││
│ │  ● CLOSE-OUT (0:60-0:75)                                    ││
│ │    Call to action and implications                          ││
│ │                                                             ││
│ │  [View Full Details ▼]                                      ││
│ │                                                             ││
│ │  [Back]                               [Generate Content]    ││
│ └─────────────────────────────────────────────────────────────┘│
│                                    ↓                            │
├─────────────────────────────────────────────────────────────────┤
│ STEP 7: GENERATE & REFINE CONTENT                               │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Your Content is Ready                                      ││
│ │                                                             ││
│ │  60-90 Second Video • Version 1                             ││
│ │                                                             ││
│ │  ┌─────────────────────────────────────────────────────┐   ││
│ │  │ FRAME 1 (0:00-0:05)                                 │   ││
│ │  │ Visual: Close-up of breaking news alert             │   ││
│ │  │ Animation: Zoom in with shake effect                │   ││
│ │  │ VO: "What if everything you knew was wrong?"        │   ││
│ │  │ Tone: [Dramatic, mysterious]                        │   ││
│ │  │ Music: Tense, building synth                        │   ││
│ │  │                                         [Copy JSON] │   ││
│ │  └─────────────────────────────────────────────────────┘   ││
│ │                                                             ││
│ │  ┌─────────────────────────────────────────────────────┐   ││
│ │  │ FRAME 2 (0:05-0:15)                                 │   ││
│ │  │ ...                                                 │   ││
│ │  └─────────────────────────────────────────────────────┘   ││
│ │                                                             ││
│ │  ──────────── Quick Refinements ────────────               ││
│ │                                                             ││
│ │  [More Dramatic] [Add Humor] [Simplify] [More Data]        ││
│ │  [Shorter] [More Emotional] [Add Edge] [More Authoritative]││
│ │                                                             ││
│ │  Or describe your refinement:                               ││
│ │  ┌───────────────────────────────────────────────────────┐ ││
│ │  │ [Type your feedback here...]                          │ ││
│ │  └───────────────────────────────────────────────────────┘ ││
│ │  [Regenerate with Feedback]                                 ││
│ │                                                             ││
│ │  [Copy All] [Start New] [View History]                      ││
│ └─────────────────────────────────────────────────────────────┘│
└─────────────────────────────────────────────────────────────────┘
```

---

## 4. Secondary Flows

### 4.1 Editing a Lens

```
┌─────────────────────────────────────────────────────────────────┐
│ LENS DETAIL (/lens/[id])                                        │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Breaking News Voice  [✏️]                                  ││
│ │                                                             ││
│ │  [Editor]  [Structured JSON]                                ││
│ │  ─────────────────────────                                  ││
│ │                                                             ││
│ │  ┌───────────────────────────────────────────────────────┐ ││
│ │  │ [B] [I] [H1] [H2] [•] [1.] ["] [Link]                 │ ││
│ │  ├───────────────────────────────────────────────────────┤ ││
│ │  │                                                       │ ││
│ │  │ # Identity & Mission                                  │ ││
│ │  │                                                       │ ││
│ │  │ **Name:** TechPulse Daily                             │ ││
│ │  │                                                       │ ││
│ │  │ **Tagline:** "Tech news that matters, delivered      │ ││
│ │  │ with an edge"                                         │ ││
│ │  │                                                       │ ││
│ │  │ **Mission:** To cut through the noise and deliver    │ ││
│ │  │ tech news that actually impacts your life...         │ ││
│ │  │                                                       │ ││
│ │  └───────────────────────────────────────────────────────┘ ││
│ │                                                             ││
│ │  Version 3 • Unsaved changes                                ││
│ │                                                             ││
│ │  [Save Changes]                                             ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ Changes auto-sync to JSON on save. Version history preserved.   │
└─────────────────────────────────────────────────────────────────┘
```

---

### 4.2 Reviewing History

```
┌─────────────────────────────────────────────────────────────────┐
│ HISTORY (/history)                                              │
│                                                                 │
│ ┌─────────────────────────────────────────────────────────────┐│
│ │  Your Content History                                       ││
│ │                                                             ││
│ │  Filter: [All ▼]  [Completed]  [Pending]  [Failed]         ││
│ │                                                             ││
│ │  ┌─────────────────────────────────────────────────────┐   ││
│ │  │ Breaking: Major Tech Company...                     │   ││
│ │  │ 60-90 second video • Breaking News Voice            │   ││
│ │  │ 22-Jan-2026 at 2:34 PM          [Completed ✓]       │   ││
│ │  └─────────────────────────────────────────────────────┘   ││
│ │                                                             ││
│ │  ┌─────────────────────────────────────────────────────┐   ││
│ │  │ Climate Summit Updates...                           │   ││
│ │  │ Tweet thread (8) • Weekend Features Voice           │   ││
│ │  │ 21-Jan-2026 at 11:15 AM         [Completed ✓]       │   ││
│ │  └─────────────────────────────────────────────────────┘   ││
│ │                                                             ││
│ └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│ Click card → View run details → Can re-run with modifications   │
└─────────────────────────────────────────────────────────────────┘
```

---

### 4.3 News Roundup Podcast Generation

```
┌─────────────────────────────────────────────────────────────────┐
│ PODCAST PAGE (/dashboard/podcasts)                               │
│                                                                  │
│ ┌──────────────────────────────────────────────────────────────┐│
│ │  News Roundup Podcasts                                       ││
│ │  Type any topic and generate a two-person podcast covering   ││
│ │  relevant stories                                            ││
│ │                                                              ││
│ │  ┌────────────────────────────────────┐  ┌──────────────┐   ││
│ │  │ What topic do you want a podcast   │  │  🎙 Generate  │   ││
│ │  │ about?                             │  └──────────────┘   ││
│ │  └────────────────────────────────────┘                      ││
│ │                                                              ││
│ │  Voice: [Neutral tone ▼]   (optional lens selector)          ││
│ └──────────────────────────────────────────────────────────────┘│
│                                                                  │
│ User types a topic (e.g. "AI regulation in Europe") and clicks   │
│ Generate. Topic can be anything — 1-500 characters.              │
│                                    ↓                             │
├──────────────────────────────────────────────────────────────────┤
│ PHASE 1: Article Selection (synchronous, ~3-8 seconds)           │
│                                                                  │
│ ┌──────────────────────────────────────────────────────────────┐│
│ │  ┌────────────────────────────────────┐  ┌──────────────┐   ││
│ │  │ AI regulation in Europe            │  │ ⏳ Selecting..│   ││
│ │  └────────────────────────────────────┘  └──────────────┘   ││
│ │                                                              ││
│ │  ⏳ Selecting articles...                                    ││
│ └──────────────────────────────────────────────────────────────┘│
│                                                                  │
│ Backend flow:                                                    │
│ 1. Validate topic (non-empty, ≤500 chars)                        │
│ 2. Clean up stuck episodes (>15 min in non-terminal status)      │
│ 3. Check global lock (one generation at a time per user)         │
│ 4. Fetch candidate pool: top 50 recent articles (7 days)         │
│ 5. AI Call 1: Send topic + article titles/summaries to Claude    │
│    → AI returns 3-10 most relevant article IDs                   │
│ 6. Validate returned IDs against candidate pool                  │
│ 7. If <3 valid articles → return error                           │
│ 8. Insert episode row (topic stored in `category` column)        │
│ 9. Insert episode-article join rows                              │
│ 10. Return episodeId to frontend                                 │
│                                    ↓                             │
├──────────────────────────────────────────────────────────────────┤
│ PHASE 2: Script Generation (background, fire-and-forget)         │
│                                                                  │
│ ┌──────────────────────────────────────────────────────────────┐│
│ │  ⏳ Writing script...                                        ││
│ └──────────────────────────────────────────────────────────────┘│
│                                                                  │
│ Frontend polls GET /api/podcasts/[id] every 3 seconds.           │
│                                                                  │
│ Backend flow:                                                    │
│ 1. Status → 'generating_script'                                  │
│ 2. Fetch lens markdown if lensVersionId provided                 │
│ 3. Build multi-article prompt (all selected articles)            │
│ 4. AI Call 2: Generate podcast script via GENERATE_NEWS_ROUNDUP  │
│    → Returns structured JSON: intro, segments, outro             │
│ 5. Calculate word count + estimated duration (150 WPM)           │
│ 6. Status → 'synthesizing_audio'                                 │
│                                    ↓                             │
├──────────────────────────────────────────────────────────────────┤
│ PHASE 3: TTS Audio Synthesis (background, continues)             │
│                                                                  │
│ ┌──────────────────────────────────────────────────────────────┐│
│ │  ⏳ Synthesizing voices...                                   ││
│ └──────────────────────────────────────────────────────────────┘│
│                                                                  │
│ Backend flow:                                                    │
│ 1. For each segment → for each dialogue turn:                    │
│    - HOST (Aiden voice) or GUEST (Jennifer voice)                │
│    - Chunk text into ≤500 char pieces                            │
│    - Call DashScope Qwen3-TTS per chunk                          │
│    - Concatenate chunk WAV buffers into turn buffer              │
│ 2. Interleave all turn buffers with 0.5s silence gaps            │
│ 3. Concatenate into final WAV                                    │
│ 4. Upload to Supabase Storage: {userId}/podcasts/{id}/episode.wav│
│ 5. Status → 'completed', set storage_path + completed_at         │
│                                    ↓                             │
├──────────────────────────────────────────────────────────────────┤
│ PHASE 4: Completed — Episode Ready                               │
│                                                                  │
│ ┌──────────────────────────────────────────────────────────────┐│
│ │  ⏳ Generating... button resets                               ││
│ │                                                              ││
│ │  EPISODE HISTORY                                             ││
│ │                                                              ││
│ │  ┌────────────────────────────────────────────────────────┐  ││
│ │  │ [AI regulation in Europe] Feb 26, 2026  4:32  5 stories│  ││
│ │  │ EU AI Act Enforcement / Brussels Tech Summit / ...     │  ││
│ │  │                                           [🗑] [▼]     │  ││
│ │  └────────────────────────────────────────────────────────┘  ││
│ │                                                              ││
│ │  Click to expand → Audio player + full transcript            ││
│ │                                                              ││
│ │  ┌────────────────────────────────────────────────────────┐  ││
│ │  │ ▶ ──────●────────────────────── 0:00 / 4:32           │  ││
│ │  │                                                        │  ││
│ │  │ HOST: Welcome to today's news roundup! We've got some  │  ││
│ │  │ fascinating developments in AI regulation across...     │  ││
│ │  │                                                        │  ││
│ │  │ GUEST: That's right! The EU AI Act enforcement...      │  ││
│ │  │ ...                                                    │  ││
│ │  └────────────────────────────────────────────────────────┘  ││
│ └──────────────────────────────────────────────────────────────┘│
└──────────────────────────────────────────────────────────────────┘
```

#### Data Flow Summary

```
User types topic
       │
       ▼
POST /api/podcasts/generate { topic, lensVersionId? }
       │
       ├─ Validate topic (1-500 chars)
       ├─ Auth check
       ├─ Clean stuck episodes (>15 min)
       ├─ Global lock check (one per user)
       │
       ├─ fetchCandidateArticles()        ← top 50 articles, 7 days
       │       │
       │       ▼
       ├─ selectArticlesByTopic()         ← AI Call 1 (synchronous)
       │       │                             Claude selects 3-10 articles
       │       ▼
       ├─ INSERT podcast_episodes         ← topic stored in `category`
       ├─ INSERT podcast_episode_articles ← join table with display_order
       │
       ├─ Return { episodeId }            ← HTTP response ends here
       │
       └─ generatePodcastBackground()     ← Fire-and-forget async
               │
               ├─ Status: generating_script
               ├─ AI Call 2: GENERATE_NEWS_ROUNDUP_PODCAST
               │     → PodcastScriptOutput JSON
               │
               ├─ Status: synthesizing_audio
               ├─ DashScope TTS per dialogue turn
               │     HOST = Aiden, GUEST = Jennifer
               │     500 char chunks, 0.5s silence gaps
               │
               ├─ Upload WAV to Supabase Storage
               └─ Status: completed
```

#### Key Behaviors

| Behavior | Detail |
|----------|--------|
| **Global lock** | Only one podcast generation at a time per user |
| **Stuck cleanup** | Episodes >15 min in non-terminal status auto-marked `failed` on next attempt |
| **Auto-resume** | On page load, checks for any in-progress episode and resumes polling |
| **409 handling** | If user tries to generate while one is in progress, frontend resumes polling for existing episode |
| **Candidate pool** | 50 most recent articles within 7 days, privacy-filtered (editorial + user's own) |
| **AI validation** | Every article ID returned by AI is validated against the candidate pool set |
| **Minimum articles** | AI must select at least 3 relevant articles, otherwise shows error |

#### Error States

| Error | Trigger | User Sees |
|-------|---------|-----------|
| Empty topic | User submits blank input | Button disabled (client-side) |
| Topic too long | >500 characters | "Topic must be 500 characters or less" |
| Not enough articles | <3 articles in last 7 days | "Not enough articles available (need at least 3)" |
| No relevant matches | AI finds <3 relevant articles for topic | "Could not find enough relevant articles for this topic" |
| Already generating | User has an in-progress episode | Frontend resumes polling (409 + episodeId) |
| Generation failed | Script gen or TTS error | Error banner with message from backend |
| Stuck episode | Episode stuck >15 min | Auto-cleaned on next generate attempt |

---

## 5. Error States & Edge Cases

### 5.1 No Lens Created

```
User tries to create content without a lens:
→ Step 2 shows: "No lenses found. Create your first lens to continue."
→ Link to /lens/new
```

### 5.2 AI Generation Failure

```
AI fails to generate angles/storyboard:
→ Show error message with retry option
→ "Something went wrong. Please try again."
→ [Retry] button
```

### 5.3 Empty Article List

```
No articles in last 24 hours:
→ Falls back to 9 most recent articles
→ Shows: "Showing recent articles (no new articles in last 24 hours)"
```

### 5.4 Session Expired

```
User session expires mid-workflow:
→ Redirect to /auth/login
→ After login, redirect back to /articles (not mid-wizard)
```

---

## 6. Mobile Considerations

### Key Adaptations
- Wizard steps stack vertically
- Cards become full-width
- Badges truncate with max-width
- Touch targets minimum 44px
- Bottom navigation for app shell

### Breakpoints
- Mobile: < 640px (single column)
- Tablet: 640px - 1024px (2 columns)
- Desktop: > 1024px (3-4 columns)
