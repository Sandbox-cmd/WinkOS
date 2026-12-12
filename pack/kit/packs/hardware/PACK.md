---
id: 01M9GY72MEH5P60AHFNJM52QVF
type: pack
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: hardware
version: 1.0.0
slot: domain:hardware
reads: projects/*/ideas/*
writes: projects/*/ideas/*/branches/*/work
reaches: none
tools:
always_loaded: 0
---
## What Wink does
Wink plans the physical work so each step at the bench is small, safe and checkable: what to buy, what to print, how to wire it, what to measure, and what each reading should be. It writes the models, the drawings, the code and the checklists; you do the steps that need hands, and your report of what you saw is what counts as the result.

- **A tolerance test before printing.** A small test piece with each fit at several clearances, printed first, so a whole enclosure is not wasted on half a millimetre.
- **A bring-up checklist.** The first power-on of a board as one step at a time, smallest risk first, each with the reading it should give, stopping at the first one that does not.
- **A deploy as an act.** New software for a device prepared like any outward act: the exact files and their fingerprints, the exact command, the way back, and what you should see if it worked.

No tool of Wink's reaches a device, so every deploy is a command you run yourself, from the files and the command Wink prepared.

## By hand
- [hw-buy] Order the parts on the list Wink made. By hand because Wink has no tool for any shop, and buying is money out.
- [hw-wire] Wire and power the board, from the drawing Wink made. By hand because no tool touches a soldering iron.
- [hw-flash] Flash or deploy the build Wink prepared, with the command it wrote. By hand because no tool of Wink's reaches a device in this version.
- [hw-print] Start a print from the file Wink made, with the settings written beside it. By hand because no tool of Wink's reaches a printer in this version.
- [hw-measure] Measure the part or the device and report the reading in your words. By hand because only you hold the callipers, the meter and the device.
- [hw-assemble] Assemble the printed parts with the board and the fixings, following the drawing Wink made. By hand because no tool holds a screwdriver.

## Done looks like
A device passing its check, reported in your words:

- each fit the part depends on, or each step of the bring-up checklist, has your reported result, cited by the line where you said it;
- every result is inside the range written before the step;
- the files, drawings and checklist behind it are saved in a snapshot of Wink's private working copy.
