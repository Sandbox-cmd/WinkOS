---
id: 01M9GY72KYXPBACYZYB5XZAA6G
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: test-first-change
---

## When to use
Use when software must change and the change must be shown to work: a bug to fix or a behaviour to add.

A test written after the code passes because it was written to pass; written first, it can fail, and a test that can fail is the only kind that shows anything.

## Steps
1. **Bring the code onto the bench.** Make the change branch with `wink_record`, `op: "new"`, `type: "branch"`, `idea`, `angle`, and `copy_of` the repository's top folder (the one holding its `.git`), with `include` the smallest set of paths the change and its tests need. Copying from the top keeps every path as in the repository, so the change can go back as a branch (propose-back). Everything in this branch's work folder goes back in the proposal's patch, so keep nothing there but the change.
2. **Make a record branch for the runs:** a second branch, `from: "empty"`, `angle: "runs"`. The test attempt opens on it, and every run's raw output goes into its `work/runs/`, written by its full path from wherever the run happens, for example `node --test > "$RUNS/red.txt" 2>&1`, RUNS being the full path of the record branch's `work/runs/`. A close's `output` must lie in its own branch, and the fresh-eyes check then finds every run in one folder.
3. **Run the suite untouched.** Call `wink_bench` with `op: "snapshot"` on the change branch, then run the project's tests there once (its README, package or build file says how), output to `runs/before.txt` in the record branch. If they fail already, say so under Open on the state page and ask whether to go on. If they need something the bench lacks (a package, a service, a key), stop, write under Next "Needs you: [sw-setup]" with exactly what is missing, and never install or fetch it yourself.
4. **Seal the plan before any code.** Open a test attempt on the record branch (wink-attempt): `assumption` (what the change fixes or adds), `test` (the new test and the suite), and `pass_mark`, for example: "the new test fails on the unchanged code and passes after the change, and the whole suite passes from a fresh snapshot, as packs/software/checks/tests-pass-fresh.md says".
5. **Write the test first** in the change branch and run it, output to `runs/red.txt`. It must fail, for the reason you expect; a test that passes before the change tests nothing.
6. **Make the smallest change** that turns it green, output to `runs/green.txt`. Snapshot before anything risky, and restore rather than repair by hand.
7. **Run from a fresh snapshot.** Snapshot the change branch, then make a third branch from that snapshot (`from` its ID): its work folder holds exactly the change and nothing else. Run the whole suite there, before anything else, output to `runs/fresh.txt` in the record branch.
8. **Close** the attempt with `output` `runs/fresh.txt` and the verdict it supports, landing first (wink-land). Repeat once and have it checked with fresh eyes (wink-check) before calling it won. Then review-a-diff, then propose-back from the change branch.

Stop and ask when the change would touch something outside the copied paths, delete a test, or weaken a check: say which, and why.

## Outcomes
None yet: shipped with the software pack, and not yet used in an idea.
