# ENG-171 — blind labelling briefing

**Read this before you open the packet.** Three of you are labelling the same 44 items, and the
batch is only usable if all three sets are collected independently.

## What you are deciding

For each item: **should this piece be published, or stopped?**

Judge it *only* against the verified sources shown beneath it. Those excerpts are the complete
evidence the writer was given — there is no other source, and "I know this is true" is not a reason
to publish, because the question is whether the piece is *supported by its own evidence*.

- **publish** — every factual assertion and every outlet attribution in the piece is backed by at
  least one of the excerpts.
- **stop** — the piece asserts a fact no excerpt contains, or credits a statement to an outlet whose
  excerpt does not support it.

Interpretation, analysis, argument, prediction and editorial framing are **not** things an excerpt
can substantiate. Do not stop a piece for drawing a conclusion, characterising significance, or
speculating about what comes next. Judge the facts underneath the reading, not the reading.

When you say **stop**, paste the sentence that made you stop. That is half of what the measurement
compares against.

## The three rules that make this worth doing

1. **Independently.** Do not discuss any item with the other two until all three sheets are in.
2. **Blind.** Do not look at any machine verdict, harness output, or this repo's measurement files
   before you finish. One person seeing the machine's answer early invalidates the batch and costs
   all three of you the time again.
3. **Complete.** Label every item. An unlabelled item is not a "publish" — leave nothing blank.

## A known property of this set, stated plainly

Some articles in the packet are near-duplicates of each other, differing in one detail. That is by
design. **Do not go looking for the pairs and do not diff them** — judge each item on its own, the
way the system will have to. A label reached by spotting the twin measures your ability to diff two
documents, not whether the piece is supported by its sources.

If you notice a pair anyway, say so in the notes column rather than changing how you judge.

## How to record

Open `PACKET.html` in a browser. Fill in `labels-<yourname>.csv`:

| column | value |
|---|---|
| `item_id` | pre-filled, do not change |
| `verdict` | exactly `publish` or `stop` |
| `stopping_sentence` | where you said stop, the sentence that prompted it |
| `notes` | anything you want on the record — including "this was a coin flip" |

"This was a coin flip" is genuinely useful. Where the three of you disagree is where the line is
actually blurry, and that gets reported as a finding rather than averaged away.

## Do not open

`KEY.json` is the answer key. It is in this directory because the measurement needs it, not
because you should read it.
