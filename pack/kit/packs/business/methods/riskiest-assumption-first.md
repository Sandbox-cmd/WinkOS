---
id: 01M9GY72MMJR088H070Y62GN0B
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: riskiest-assumption-first
---

## When to use
Use when an idea for a product or a service needs several things to be true, to test first the one that would sink it, before anything is built.

## Steps
1. **List the assumptions** under the three risks: people want it, it can be built, it can sustain itself. Each is one sentence that could turn out false, such as "parents of under-fives will pay 40 a month".
2. **Grade each** on the evidence scale as it stands: 0 a plan or an opinion, 1 what people say, 2 how they react to something they can see or hold, 3 an action costing them little, 4 an action with something real at stake, 5 real behaviour, repeated. Your own output and the person's enthusiasm never rate above 1.
3. **Rank them.** The riskiest is the one with the least evidence that would end the idea if false. Give the person your ranking once, with what it rests on. If they put another first, record the decision with your objection (wink-land) and test theirs.
4. **Pick the cheapest test that raises its level,** and seal it: a test attempt with `assumption`, `test` and a `pass_mark` holding a number and what it is counted out of, such as "at least 6 of 40 visitors leave an email". The other methods of this pack are the usual tests: interview-script for level 1, smoke-test-page for 2 or 3, price-test-with-a-floor for 3 or 4.
5. **Count evidence by lineage.** Keep each outside text a result rests on as a source (`wink_record`, `op: "new"`, `type: "source"`, `text`, `from`, and `repeats` when it copies another), then call `wink_status` with `lineage` set to their IDs and grade by its `count`.
6. **Stop at the gates:** first money out, first public exposure, first commitment to another person or company. Show each risk's level; the person decides.
7. **Re-rank after every result.** A refuted assumption that would end the idea goes first under Needs you, with its level and what it rests on.

## Outcomes
None yet: shipped with the business pack, and not yet used in an idea.
