---
name: wink-attempt
description: "Use when working an idea on its bench: exploring, testing a hunch, or beating a number. Picks the mode, writes the prediction and pass mark before any result, seals them through wink_record, works only in the branch's work folder, and closes with the raw output and a verdict."
metadata:
  id: "01M9FJBQMMZZ6CTX8Y72Q8Q686"
  type: skill
  format: "1"
  created: "2026-12-10T12:52:00.000+04:00"
  source: gate
---

# Working an attempt

An attempt is one piece of work on one branch, minutes to a few hours. Only `wink_record` opens and closes it, because a plan that can be edited after the result is no plan. A new idea takes no branch and no attempt until the person has said go (wink-take-in).

If `wink_status` for the idea offered methods under `methods`, read the one whose When to use fits this work, whole, at the path it gives, before you open the attempt: its steps are how this kind of work is done here.

**1. Open it** with `wink_record`, `op: "new"`, `type: "attempt"`, `idea`, `branch`, `mode`, and the mode's inputs:

- `explore` when little is known. No ceremony; its hunches stay guesses.
- `test` when a hunch is worth checking: `assumption` (the riskiest one, which sinks the idea if false), `test` (what you will run) and `pass_mark`, a line a stranger could apply to the output without asking you. Write it before any result: a mark chosen afterwards always fits. All three are sealed; a changed claim is a new attempt.
- `ratchet` only with a number to beat and a check the work cannot touch: `metric`, `to_beat` (a string), and `check`, a scoring script in `work/`, saved first. Its hash is sealed, so a changed script cannot close.

A new angle is a new branch, not a new attempt.

**2. Work only in the branch's `work/` folder.** Call `wink_bench` with `op: "snapshot"` and `branch` before anything risky; if it goes wrong, `op: "restore"` with that `snapshot` rather than repairing by hand. A restore answering `matched: false` goes under Open on the state page. The bench is an undo; the host's sandbox, not Wink, decides whether the shell is fenced. Either way, anything that reaches outside the bench goes through `wink_act` or becomes a written step for the person.

**3. Keep the raw output** untouched in a file in `work/`, for example `node sort.mjs > runs/t1.txt 2>&1`. The checker reads this file, never your summary.

**4. Close** with `wink_record`, `op: "close"`, `attempt`, `done` (five lines at most), `result`, `next` (`continue`, `change` or `stop`) and `verdict`: a test `supported`, `refuted` or `inconclusive`; a ratchet `kept` or `discarded`; explore `none`. A test or ratchet also takes `output` (its path inside `work/`) and `lands`: rewrite the state page first (wink-land) and pass `lands: "state"`, or `lands: "no change: <reason>"`. A test that never ran is `did-not-run`, with no output, never `refuted`: nothing was learned against the idea.

**5. Repeat a supported test once,** on the same branch, with `mode: "test"` and `repeat_of` the first attempt's ID, which copies its sealed plan. A branch is won only after the repeat and an agreeing check (wink-check).

Example. `assumption: "the website's category order is the aisle order"`, `test: "sort last month's lists by website category; compare with the aisle map"`, `pass_mark: "at least 45 of the 50 items fall in aisle order"`. `runs/t1.txt` shows 38 of 50. Land it, then close: `verdict: "refuted"`, `output: "runs/t1.txt"`, `lands: "state"`, `next: "change"`.
