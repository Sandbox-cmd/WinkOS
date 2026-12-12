---
id: 01M9GY72MK3AYHQYJGE31GJE5D
type: pack
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: business
version: 1.0.0
slot: domain:business
reads: projects/*/ideas/*
writes: projects/*/ideas/*/branches/*/work
reaches: gh:
tools: github-file
always_loaded: 0
---
## What Wink does
Wink finds out whether an idea for a product or a service can stand, by testing first the assumption that would sink it, as cheaply as the evidence allows. Each result is graded on a scale from 0 (an opinion) to 5 (real behaviour, repeated), and ten pages repeating one source count once.

- **Riskiest assumption first.** Every assumption the idea needs, under three risks (people want it, it can be built, it can sustain itself), ranked so the one that would end the idea is tested first.
- **A smoke-test page.** A page describing the offer, drafted in Wink's private working copy and placed on a private branch of a GitHub repository you made for Wink, counting who takes the next step once you show it to people.
- **An interview script.** A few questions about what people did last time, never what they think of the idea, so the answers are about behaviour rather than politeness.
- **A price test with a floor.** The lowest price the idea can live on, worked out and sealed before any price is shown, so no test ever shows a price below it.

## By hand
- [bt-talk] Talk to the people the test needs, and bring back what they said. By hand because Wink never speaks to anyone for you.
- [bt-account] Create any account the test needs, such as a page host or a form service. By hand because making an account is on Wink's hard list, which nothing unlocks.
- [bt-pay] Pay for anything the test needs, such as ads or a domain. By hand because the first money out is a gate where you decide.
- [bt-show] Put the page before people: share its address or make it public. By hand because the first public exposure is a gate where you decide.
- [bt-count] Read the visit and form counts off the page host's or form service's own records, and bring them back. By hand because Wink has no tool for those services.

## Done looks like
An evidence level per risk, its sources counted by lineage:

- the idea's state page, the one page saying where it stands, shows a level from 0 to 5 for each of the three risks;
- each level cites the attempts and sources it rests on;
- each source's count comes from Wink's lineage count, so copies of one source count once;
- a level with nothing cited is 0.
