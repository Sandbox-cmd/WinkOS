---
name: wink-land
description: "Use when an attempt has a result to close, when a finding, a surprise or the person's answer changes what is known, or when a choice must be made. Updates the state page and, when the aim has moved, the brief; records decisions with the premises they rest on, including settling or shelving an idea."
metadata:
  id: "01M9FJBQNQP9GMBQTV6G2VB27E"
  type: skill
  format: "1"
  created: "2026-12-10T12:52:00.000+04:00"
  source: gate
---

# Landing a finding

Every finding lands: it changes the state page, or is recorded as changing nothing, and why. The next session starts from the page alone.

**1. Rewrite `state.md`** before closing a test or ratchet with `lands: "state"`: the tool compares it with its opening copy. Edit the body only: the header carries the record's ID, and without it the page is no longer the record. At most 400 words:

```
# <idea name>
## Where it stands   three sentences at most; then wants it / can be built / can sustain itself, each a level 0-5 citing attempt IDs
## Known             a bullet per finding: what, attempt ID, verdict, checked or unchecked
## Open              a bullet per unknown, with who could settle it
## Next              the next step, then at most two more; a step waiting on the person begins "Needs you:"
```

A parked branch is a "Needs you:" line, not a section. A "Needs you:" line that asks for a hand step begins with its ID from the pack's By hand list: `Needs you: [hw-wire] wire the panel`. One asking only for a decision carries none.

**2. Grade each risk:** 0 a plan or opinion; 1 what people say; 2 how they react to something they can see or hold; 3 an action costing them little; 4 an action with something real at stake; 5 real behaviour, repeated. Your own output and the person's enthusiasm never rate above 1: neither has met the world. More of the same never raises a level. Keep each outside text a finding rests on as a source (`wink_record`, `op: "new"`, `type: "source"`, `text`, `from`, and `repeats` when it copies another), then call `wink_status` with `lineage` set to their IDs and count the evidence by its `count`: ten pages repeating one report are one source.

**3. Change the brief only when its aim has moved,** likewise, with one line saying why.

**4. Record each choice,** settling and shelving included. If you think the person's choice is wrong, or it rests on something nobody has checked, pass your objection as `objection`, or the unchecked thing as an "Assumed:" premise: the tool will not record it until the person replies. Say the objection in a sentence or two, say what you would record, and stop; once they reply, make the same call again and it is recorded, with their reply as its basis. Never drop an objection or an assumption to get a record through. Record it with `wink_record`, `op: "new"`, `type: "decision"`, `idea`, `options`, `chosen`, `chosen_by` (`"wink"`, or `"person"` with `said` where they chose), `comes_back_if`, and `premises`: IDs of attempts, decisions or the spark, or sentences beginning "Assumed:". Use `taste: true` only when no fact could change the choice: with no premise to break, evidence never reopens it. Take `said` IDs from `wink_status`'s `last_said`. To shelve an idea, add `shelve: true`: the tool writes how long and how often it may wake (`wake_until`, `wake_limit`, `wake_cooldown_days`, the defaults unless the person gives his own), and a phrase in double quotes inside `comes_back_if` wakes it when something arrives carrying those words, but only when the person chose the shelving (`chosen_by: "person"`, with `said`): a file or a tool never wakes a shelving Wink chose.

**5. When you disagree with the person,** say it once, with the evidence, and wait for their reply; then do it their way: recorded, a disagreement can be checked later; repeated, it is pressure. Pass it as `objection`; make `comes_back_if` what would show you right.

**6. Stop at the five gates:** first money out, first public exposure, first commitment to another person or company, anything physical made in quantity, and launch. Show each risk's level; the person decides. Before going public: a security scan, test and live apart, a way back.

Example. Known gains "Website order is not aisle order: 38 of 50 (01…, refuted, unchecked)". The person says, "Just use the website order." You call `wink_record` with their choice, the test as premise, "38 of 50 means one item in four sends you back" as `objection` and `comes_back_if: "the person reports doubling back"`; the tool holds it. You say that line once, say you would record their choice with it, and stop. They answer "Keep it"; you make the same call, it is recorded, and you build it.
