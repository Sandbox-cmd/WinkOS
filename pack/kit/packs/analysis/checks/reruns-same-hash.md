---
id: 01M9GY72M7AZWTS04V6GEWRQQB
type: check
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
---
Passed when the raw input's sha256 equals the one recorded when it came onto the bench, and the whole analysis, run again from that raw input with every file the first run made removed, gives output files whose sha256 equal the first run's, every one. A missing output, an extra one, or any difference in bytes is a fail, whatever the cause.
