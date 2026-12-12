---
id: 01M9GY72KZV774P5HHFJQXQVCG
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: review-a-diff
---

## When to use
Use before a change goes back to the person: a reader with no stake reads the change itself, never your account of it.

The worker who wrote a change reads what it meant to write. A fresh reader with only the diff reads what is there.

## Steps
1. **Write the change as a patch.** Call `wink_bench` with `op: "propose"` and `branch`. The answer gives `proposal` (the patch's path), `files_changed` and `original_changed`. If `original_changed` is true, stop: the repository's files moved since the copy, so the patch may no longer fit. Say so under Open, and copy afresh on a new branch before going on.
2. **Read the size.** If the patch holds more than the change (a run's output, build output, a lock file, formatting of untouched lines), take it out of the change branch's work folder, or restore a snapshot from before it came there (`wink_bench`, `op: "restore"`) and redo the change, then propose again. A review of noise finds nothing.
3. **Start a fresh sub-task** (the host's agent tool, or a new session) and give it three paths and nothing else: the patch, the attempt file whose Expected section holds the sealed pass mark, and the `work/runs/` folder of the branch the attempt is on, which holds every run it rests on (before, red, green and fresh, as test-first-change keeps them). Do not send your reading, the state page or the conversation.
4. **Tell it to read every hunk** and list: a change the pass mark does not need; a test that reads its own answers; a test or a check removed or weakened; a secret, a key or an address added; a file touched outside the copied paths; anything that reaches the network or another folder. It lists every path it opened.
5. **It records its finding** with `wink_record`, `op: "check"`, `attempt`, `agrees` (true or false), `opened` and `note` (one line). If it cannot reach the tool, it returns those four and you record them exactly.
6. **Land the answer** (wink-land). A disagreement goes under Open with the reviewer's note; fix it in a new attempt, never by arguing it away.
7. **Say who reviewed:** the same model in a fresh context, not an independent judge.

## Outcomes
None yet: shipped with the software pack, and not yet used in an idea.
