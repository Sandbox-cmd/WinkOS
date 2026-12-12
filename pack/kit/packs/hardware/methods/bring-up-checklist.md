---
id: 01M9GY72MGQTB0BV8SKWP0RFTM
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: bring-up-checklist
---

## When to use
Use when a board or device is powered for the first time, or after its wiring changed: one check at a time, smallest risk first, so a fault is found before it can do damage.

## Steps
1. **Write the checklist before any power,** in the branch's work folder, for example `work/bring-up.md`. Each step is one physical action and one reading, with the expected range and where it came from (a datasheet kept as a source, or a figure the person gave, cited). The usual order: no short between the power rails, measured unpowered; power with no load, and the voltage at each rail; the current drawn; the board's first sign of life (a light, a line on the serial port); then each part added one at a time.
2. **Put the safety lines in the brief.** Any limit that protects the person or the device (a maximum voltage, a part that gets hot, a battery that must not be shorted) goes under Must hold in the brief, word for word from where it came.
3. **Seal the plan.** Open a test attempt with a `pass_mark` such as "every step's reading, as the person reports it, is inside its range, taken in order, with none skipped".
4. **One step at a time.** Ask "Needs you: [hw-buy]" for any missing part, "Needs you: [hw-wire]" with the drawing's path, then each reading as "Needs you: [hw-measure]" with the step's number and its expected range. Never ask for two steps at once, and never suggest skipping one.
5. **Record each reading** in the checklist file beside its step, with the ID of the line where they said it. Do not read a value into a photo or a log they send: ask them for the number.
6. **Stop at the first reading out of range.** Say what it most likely means and the next safe action (usually power off), close the attempt refuted or inconclusive with the checklist as `output`, and land it (wink-land). The next attempt starts from that step, not from the top.
7. **All in range:** close supported; the pack's check, packs/hardware/checks/passed-in-their-words.md, says what counts.

## Outcomes
None yet: shipped with the hardware pack, and not yet used in an idea.
