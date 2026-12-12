---
id: 01M9GY72MHSF4CGYJ6T9S5NKWW
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: deploy-as-an-act
---

## When to use
Use when new software must go onto a device: prepare it as exactly as an outward act, with its way back, for the person to carry out.

That covers flashing firmware and copying a program over a cable or the network.

A deploy leaves the bench, so no snapshot undoes it. Writing it as an act, with the exact bytes, the exact command and the way back, makes it as safe to hand over as a draft.

## Steps
1. **Build on the bench.** Keep the image or files, and a text file holding their sha256 and the exact command that puts them on the device, in the branch's work folder, for example `work/deploy/`.
2. **Write the way back first:** the last build known to work, its sha256, and the command that puts it back. If there is none, say so under Open before going on: this deploy has no undo, and the person should know before running it.
3. **Write what success looks like:** what the person should see on the device if it worked (a version string on the serial port, a screen, a light), and what a failure looks like.
4. **Never run it yourself.** No tool of Wink's reaches a device in this version, so the deploy is the person's step, not a call you make: do not run a flasher, ssh or a copy to the device from the shell. Anything that reaches outside the bench goes through `wink_act` or becomes a written step for the person.
5. **Ask for it.** Under Next: "Needs you: [hw-flash]" with the path of the files, their sha256 and the command; then "Needs you: [hw-measure]" to report what the device shows, in their words.
6. **Close on their report.** Open a test attempt before asking, with a `pass_mark` taken from step 3; write the report into the work folder with the said line's ID, and close with it as `output`, landing first (wink-land). A failure gets the way back as the next "Needs you: [hw-flash]".

## Outcomes
None yet: shipped with the hardware pack, and not yet used in an idea.
