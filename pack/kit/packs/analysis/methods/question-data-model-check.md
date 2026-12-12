---
id: 01M9GY72M4JK3VC889KC7BDW1J
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: question-data-model-check
---

## When to use
Use when a question can be answered from a set of records, such as how much, how often, what changed, or whether one thing goes with another.

An answer nobody can rerun is an opinion with a chart. Four steps in a fixed order keep it a finding.

## Steps
1. **The question.** Write it on the state page under Next as one sentence a stranger could answer with a number or a yes or no, and say which risk of the idea it bears on.
2. **The raw input.** If the data lives in a service Wink has no tool for, write under Next "Needs you: [an-export]" with what to export, from where, and for which dates, and ask for the folder's path. Make a branch with `copy_of` that folder and `include` the export alone: the file arrives at the top of the branch's `work/`, under its own name. Keep it there untouched, record its sha256 (`shasum -a 256`) in `work/runs/raw.sha256`, and never edit it: every cleaning step is a script that reads it there and writes under `work/out/`.
3. **Look before modelling.** Open an exploring attempt. Count the rows, the columns, the missing values and the date range, and write what you see under Known as guesses.
4. **Seal the model.** Open a test attempt before running anything that answers the question: `assumption` (the answer you expect, and why it matters), `test` (the script, its input and what it writes), and a `pass_mark` a stranger can read off the output, such as "the share of orders returned in November is under 5% of 1,200 orders".
5. **One script, raw to answer.** Write the whole path as scripts in `work/`, every file they make going under `work/out/` and nowhere else. Run it once, for example `node analyse.mjs > runs/t1.txt 2>&1`, and record the sha256 of every file under `out/` in `runs/hashes-1.txt`. No hand edits between steps.
6. **The rerun check.** Call `wink_bench` with `op: "snapshot"`, so the first run is kept, then delete the whole `out/` folder, run the same command again, and record `runs/hashes-2.txt`. The pack's check, packs/analysis/checks/reruns-same-hash.md, passes only when the raw input's fingerprint is unchanged and every output's fingerprint matches. A difference means something besides the input moved (a clock, an unfixed random seed, an unordered listing): find it and fix it in a new attempt.
7. **Close** with `output` the first run's file and the verdict it supports, landing first (wink-land). Before calling it won, run held-out-slice when anything was fitted, repeat once, and have it checked with fresh eyes (wink-check).

Stop and ask when the data holds more about people than the question needs: say which columns, and drop them in the first script unless the person says otherwise.

## Outcomes
None yet: shipped with the analysis pack, and not yet used in an idea.
