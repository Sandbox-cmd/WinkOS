---
id: 01M9GY72M1MKV0E6MD7TBWNFF8
type: check
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
---
Passed when the project's own test command, run in the work folder of a branch made from the snapshot that will be proposed, before anything else ran there, exits with 0, and its raw output, kept untouched in the work folder of the branch whose attempt it closes, shows every test run and none failed. A suite that could not start, a test skipped because of an error, or an output file that was edited after the run is a fail.
