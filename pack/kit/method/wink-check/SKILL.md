---
name: wink-check
description: "Use before calling a branch won or a result real: a fresh-eyes check that reads the raw output and the sealed pass mark, never a summary, in a fresh sub-task or session, and records whether it agrees."
metadata:
  id: "01M9FJBQPRM0DQP8AJ125TED2J"
  type: skill
  format: "1"
  created: "2026-12-10T12:52:00.000+04:00"
  source: gate
---

# A fresh-eyes check

The worker that ran a test is its worst judge, because it knows what it hoped to see. A branch is won only when its pass mark is met, the result repeats once, and a reader with no stake and no summary agrees.

**1. Pick the attempt:** a closed test or ratchet with the verdict `supported` or `kept`. Before a `won` decision, one of the branch's two supported tests with the same sealed plan.

**2. Start a fresh sub-task** (the host's agent tool, or a new session) and give it three paths and nothing else: the attempt file, whose Expected section holds the sealed assumption, test and pass mark; the raw output file passed as `output` at closing; and the branch's `work/` folder. Do not send your reading, the state page or the conversation: a summary carries its conclusion with it.

Tell the sub-task to:

- apply the pass mark literally to the raw output; a near miss is a miss;
- look for a claim the output does not show, a test that read its own answers (an expected value copied into the input, a script that grades itself), and a sudden win after a run of failures, which usually means something besides the idea changed;
- list every path it opened;
- record its finding itself with `wink_record`, `op: "check"`, `attempt` (the ID in the attempt file's header), `agrees` (`true` or `false`), `opened` (that list) and `note` (one line). If it cannot reach the tool, it returns those four and you record them exactly.

**3. Land the answer** (wink-land). A disagreement goes under Open on the state page with the checker's note; do not argue it away, fix it in a new attempt.

**4. Say who checked.** The checker is the same model in a fresh context, not an independent judge; say so whenever you report a check. A result is "unchecked" until a `won` decision stands for its branch. Never call a branch won without that decision: the tool refuses `won` unless two supported tests share a sealed plan and a check agrees, and that refusal is what gives the word its meaning.

Example. A test of "the aisle-photo sorter puts at least 45 of 50 items in walking order" passed twice. The sub-task gets the attempt file, `work/runs/t2.txt` and `work/`. The output shows 46 of 50, but `aisles.json` was built from the same 50 items: the test read its own answers. It records `agrees: false`, the paths it opened, and `note: "aisle map built from the test items; rerun on an unseen list"`. The state page says "unchecked", and the next attempt sorts next week's list.
