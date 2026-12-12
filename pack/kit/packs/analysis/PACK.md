---
id: 01M9GY72M3284P44QMGM9QB4N7
type: pack
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: analysis
version: 1.0.0
slot: domain:analysis
reads: projects/*/ideas/*
writes: projects/*/ideas/*/branches/*/work
reaches: none
tools:
always_loaded: 0
---
## What Wink does
Wink answers a question from your data in a way anyone can run again and get the same answer. Every step is a script that starts from the untouched raw file, so the answer can be traced to the rows it came from.

- **Question, data, model, check.** One question in a sentence, the raw data kept exactly as it came, a model written before the result is seen, and a rerun that must give identical output.
- **A held-out slice.** Some rows are set aside before anything is fitted and opened once, at the end, so a pattern that only fits the rows it was found in shows up as one.
- **A sensitivity sweep.** Each choice the answer rests on (a cut-off, a date range, a cleaning rule) is moved to a low and a high value, to show which ones the conclusion depends on.

## By hand
- [an-export] Export the data from the service it lives in and save the file in a folder you name for Wink. By hand because Wink has no tool for that service, and the export runs under your own account.

## Done looks like
An analysis that reruns to the same output, with its held-out check:

- the raw input's fingerprint (its sha256) was recorded when it came onto the bench, Wink's private working copy, and still matches;
- a second run from the raw input, with every file the first run made removed, gave output files whose fingerprints all equal the first run's;
- the held-out rows were opened once, after the model was fixed, and their result is kept beside the pass mark (what counts as success) sealed before it.
