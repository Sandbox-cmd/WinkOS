---
id: 01M9GY72M6RQD14XDSN9R23Z29
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: sensitivity-sweep
---

## When to use
Use when an answer rests on choices someone could have made differently, to find which ones the conclusion depends on.

Such choices are a cut-off, a date range, a cleaning rule or an assumed rate.

## Steps
1. **List the choices** in `work/sweep.md` before running anything: for each, the value used, where it came from (the person's words cited by line, a source, or a guess marked as one), and a low and a high value a reasonable person might pick instead.
2. **Seal the claim.** Open a test attempt: `assumption` "the conclusion holds across these ranges", and a `pass_mark` that names what must not change, such as "at every low and high value the ranking of the three regions is the same" or "the answer stays above 5%".
3. **Sweep one choice at a time.** One script moves each choice to its low and its high value with the others held at their used values, and writes one table, for example `work/runs/sweep.txt`, a row per run with the choice, the value and the result. It reads the same raw input and writes under `work/out/`, as question-data-model-check does, so the sweep reruns too.
4. **Close** with the table as `output`. Supported when nothing flips; otherwise refuted, naming each choice that flips the conclusion and at what value.
5. **Land it** (wink-land). Each choice that flips the conclusion goes under Open with who could settle it. When only the person knows the right value, ask them which, as a plain "Needs you:" line with no hand-step ID: it is their decision, and their answer is a cited line, never a value you pick for them.

## Outcomes
None yet: shipped with the analysis pack, and not yet used in an idea.
