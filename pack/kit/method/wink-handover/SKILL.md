---
name: wink-handover
description: "Use at the handover time, after a gap, or when the person asks 'where are we', 'catch me up' or for a status. Writes one handover covering every idea in about two minutes of reading, ordered by what affects the person's next decision."
metadata:
  id: "01M9FJBQQTB96YZMJTMNYQWZVP"
  type: skill
  format: "1"
  created: "2026-12-10T12:52:00.000+04:00"
  source: gate
---

# Writing the handover

One page the person reads in two minutes and can act on. At most 450 words for all ideas together, about two minutes at 225 words a minute.

1. Call `wink_status` with `ideas: true` and `standing: true`. Read its `waiting_for_you` first: everything that waits for the person, each with its `kind` and `what`, a sentence saying what it is and what their answer does. The kinds: `knock`, an act held until their yes or no; `decision`, a decision Wink objected to or found resting on something unchecked, not recorded until they reply; `duty` and `interest`, standing work that does nothing until they approve it on the board; `packs`, packs Wink proposed for an idea; `outside`, a record written after outside content, waiting for them to read it. Each item goes under Needs you once, in its `what` words. The answer also lists every idea with `id`, `name` and `path`, each one's open attempts with their age in minutes, and `verifies`, whether the log checks out; an idea woken from its shelf comes first, and opens Needs you. `standing` says what standing work did: each duty that fired or reached its limit, each notice shown, and the week's sample of arrivals filed without telling the person. List the sample and the notices under Needs you: first the sample's `line` word for word ("filed quietly: n; sampled k; you said m should have reached you"), then each sampled arrival by its `summary` from `items`, never by its ID, which tells him nothing. Say each wake and each wake held back (`wakes_held`), each duty held back and why, the dropped repeats, and each firing whose time something outside chose (`outside_chose`). Record each answer he gives with `wink_record`, `op: "sample"`: an `arrival` with `missed`, or a `notice` with `worth`, true or false, and `said`, the line where he said it. Copy every count (firings, samples, wakes, dropped repeats) from the status answer as it gives it; never count for yourself. A queue line Wink's service started is gone from `queue.md` by design, so a page asking the person to put one back is not a Needs you item.
2. For each idea, call `wink_status` with `idea` set to its `id`: the answer's `context` gives its state page in full, so do not open `state.md` again (open it only when `pointers` names it instead). Use the state page and nothing else: no attempt files, no work folders, no memory of the conversation. The state pages are what the next session will have; if the handover needs something they lack, fix the page first (wink-land) rather than supplying it from memory.
3. Find the newest handover in `handovers/`: its time is `<from>`, now is `<to>`. With none, `<from>` is when the oldest idea started.
4. Call `wink_record` with `op: "new"` and `type: "handover"`, then Edit the body at the path it returns, never its header (it carries the record's ID; without it the page is no longer the record), in exactly this outline:

```
# Handover, <from> to <to>
## Needs you                   numbered: the idea, the one thing, why now, what waiting costs
## About to become permanent   drafts in outbox/, decisions about to settle, branches about to go
## Each idea                   needing-you first, then most changed: stands, tried, surprised me, next (a line each)
## Not sure it happened        open attempts over a day old, a log that does not verify, a restore that did not match, a decision not counted
## How I changed my working    usually "nothing" in stage 1
```

Order everything by what affects the person's next decision, because the first lines are the ones read. Needs you opens with each idea's `flagged` decisions, one line each: the decision, its `because` (which quotes the claim that stopped holding or was deleted), and whether the decision still stands. A settled idea comes back this way, so its flags go first under Needs you, before the "Needs you:" lines under each page's Next. Not sure it happened lists open attempts older than 1,440 minutes, `verifies: false`, a spark the host started (`spark_struck`), and any unmatched restore or uncounted decision a state page records. An empty section says "nothing".

Invent nothing. Every line traces to a state page or the status answer; if no page names a surprise, write none. A guess in a handover becomes the person's belief by morning.

Count the words before you finish. Over 450, shorten lines; never drop an idea.

Example, one idea of three:

```
## Needs you
1. Shopping list in aisle order: photograph the aisle signs on Saturday's shop. The sorter cannot be tested without them; waiting costs a week.
## Each idea
- Shopping list in aisle order. Stands: wants it 1, can be built 1, can sustain itself 0. Tried: sorting by website category (38 of 50, refuted). Surprised me: the bakery is mid-shop. Next: sort by the photographed aisles.
```
