---
id: 01M9GY72MF35FAWETPZQBJ7JPW
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: tolerance-test-before-printing
---

## When to use
Use before printing an enclosure or any part that must fit another, so a full print is not wasted on a gap of half a millimetre.

A printer's real sizes differ from the model's by an amount only a printed test shows; a small coupon takes minutes and a little filament.

## Steps
1. **List the fits** the part depends on (a board in its slot, a lid on its box, a screw in its hole, a connector through its opening), each with its nominal size and where that size came from: a datasheet kept as a source, or the person's measurement cited by their line. A size nobody measured is written as a guess and goes first on the list to measure.
2. **Model a coupon:** a small piece holding each fit at the nominal size and at steps of clearance, for example 0.1, 0.2, 0.3 and 0.4 mm, each step labelled on the part. Keep the model and the script or file that makes it in the branch's work folder, with the printer settings it assumes in a text file beside it.
3. **Seal the plan.** Open a test attempt: `assumption` (the clearance you expect to fit, and why), `test` (print the coupon, try each fit), and a `pass_mark` such as "for each fit, the person reports a clearance that slides in by hand without force and without play".
4. **Ask for the hands.** Under Next on the state page: "Needs you: [hw-buy]" for any part not in hand, "Needs you: [hw-print]" with the coupon's path and settings, then "Needs you: [hw-measure]" to try each fit and say which clearance fits. Ask one step at a time.
5. **Keep their words.** When the person reports, write the results into a file in the work folder (one line per fit, with the said line's ID), and close the attempt with that file as `output` and the verdict it supports, landing first (wink-land). A fit they could not try is inconclusive, never a pass.
6. **Then the real part.** Model the full part with the chosen clearances and ask "Needs you: [hw-print]" for it, then "Needs you: [hw-assemble]" with the drawing's path. A change of printer, material or settings means a new coupon.

## Outcomes
None yet: shipped with the hardware pack, and not yet used in an idea.
