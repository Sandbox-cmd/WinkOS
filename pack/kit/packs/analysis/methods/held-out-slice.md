---
id: 01M9GY72M53S425259EB5MNVKE
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: held-out-slice
---

## When to use
Use when a model, a rule or a pattern was found in data and might only fit the rows it was found in: test it once on rows it never saw.

## Steps
1. **Split before fitting anything.** Choose the held-out rows by a rule written into the splitting script: a fixed random seed, or the latest period by date when the question is about the future. Write them to `work/held-out/`, record their sha256 in `work/runs/held-out.sha256`, and do not open them.
2. **Seal the bar.** Open a test attempt whose `pass_mark` says what the held-out result must reach, compared with the fitted rows, such as "the error on the held-out rows is no more than 1.2 times the error on the rows it was fitted on". It is sealed before any fitting.
3. **Fit on the rest only.** Every script reads from the fitting rows; none reads `held-out/`. Snapshot when the model is fixed.
4. **Open the slice once.** Run the fixed model on the held-out rows and keep the raw output in `work/runs/`. Check the fingerprint of `held-out/` first: if it changed, the slice is no longer held out.
5. **One look only.** If you change the model after seeing the held-out result, the slice is spent: make a new slice from new rows, in a new attempt, or say plainly that the finding has no held-out check.
6. **Close** with the held-out run as `output` and the verdict the pass mark gives, landing first (wink-land). A refuted held-out check goes under Known as it is; the fitted result alone is not a finding.

When the data is too small to set rows aside and still fit, say so under Open, with how many rows there are, and grade the finding as unchecked.

## Outcomes
None yet: shipped with the analysis pack, and not yet used in an idea.
