/**
 * ENG-890 — the operators' own words from three production carousels (prod `agent_tasks.input`,
 * 28 Sept 2026), the requests the pipeline lost on the way to the writer.
 */

/** Aurum n=26 — Stephanie's draft. n=27 was the next message in the same chat: "Retry the carousel". */
export const AURUM_N26_MESSAGE = `I want to make a thought provoking "storytelling" style carousel for Stephanie. This is not something you can find in a news story - it's more opinion centered and coming from Stephanie's own experience.

Before you begin this task, ask me as many clarifying questions as you need until you understand 95% of the scope of this assignment.

I have a sample copy for the post - you can tweak the copy as you see fit, and use it for the carousel. You can also decide how you want to spread it out across multiple slides, how you want to create a hook for slide 1 and how you want the narrative to flow in a way that makes the post sound interesting to read. Here is the copy:

You've probably driven past three listed companies today. You just didn't clock it.

We talk about the stock market like it's a separate world. A place for fund managers and charts, not the drive to work.

But look again. The logistics hub moving your parcels. The supplier providing eggs at your usual kopitiam. The manufacturer producing a part in your car.

Behind most ticker symbols is a founder who started small, sometimes with just one vehicle, and built something that now employs hundreds of people in a town like yours.

When one of these companies rings the bell at Bursa Malaysia, it isn't only about where the share price opens.

It's a local business that survived the grind, created jobs and reached the main stage. That's worth paying attention to.

So the next time you're stuck in traffic: how many listed companies do you think you just passed?`

export const AURUM_N27_MESSAGE = 'Retry the carousel'

/** The draft alone, as the chat agent should pass it in `operator_copy`. */
export const AURUM_DRAFT = AURUM_N26_MESSAGE.slice(AURUM_N26_MESSAGE.indexOf("You've probably driven past"))

/** Asad n=7 — "Keep copy exactly as written"; every slide was rewritten and the hook never appeared. */
export const ASAD_N7_MESSAGE = `Create a highly engaging LinkedIn carousel for a Web3 / AI / Product & Marketing professional.

Topic: “AI isn’t replacing marketers. It’s replacing marketers who refuse to adapt.”

Create 7 slides with a premium, editorial LinkedIn aesthetic.

Slide 1 — HOOK
“AI isn’t replacing marketers.
It’s replacing marketers who refuse to adapt.”
Make this slide extremely bold, minimal and scroll-stopping.

Slide 4 — WHAT CHANGED
Show the evolution:
Search → Create → Automate → Think → Decide

Slide 7 — DISCUSSION / CTA
“The biggest AI advantage won’t belong to the person using the most tools.
It’ll belong to the person redesigning their workflow.”
Then add:
“What are you still doing manually?”

- Keep copy exactly as written`

/** Myco n=10 — the morning editorial's execution message, as `buildExecutionInstruction` wrote it. */
export const MYCO_N10_MESSAGE = `Make today's scheduled piece for this client. It is already planned; nothing here is a suggestion.

Format: a single card (the card, then the brand end card — 2 slides)
Bucket: global_footprint

Headline:
<pick_headline>
Bavuma and Miller centuries seal ODI series for South Africa
</pick_headline>

Angle:
<pick_angle>
South Africa beat Australia by 32 runs to wrap up the ODI series, a result cricket fans here will compare against Pakistan's own recent form against these sides
</pick_angle>

Sources — research exactly these and no others:
<pick_sources>
1. South Africa power to ODI series win as Australia’s middle order struggles again — https://www.theguardian.com/sport/2026/sep/27/south-africa-australia-second-mens-cricket-odi-report
</pick_sources>

[Automated execution run — no human is watching. Produce EXACTLY the one piece described above and nothing else. Then call generate_full_pipeline for the format named above, then call complete_task.]

[Automated run — no human is watching. Produce exactly one on-brand draft for later review, then call complete_task. Never publish.]`
