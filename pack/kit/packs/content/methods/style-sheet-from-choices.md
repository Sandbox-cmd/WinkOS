---
id: 01M9GY72MADCTDEJANXJC7W3N0
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: style-sheet-from-choices
---

## When to use
Use when several choices about a look or a voice have been made and the next pieces should follow them without asking again.

## Steps
1. **Gather the choices.** Read the choice records for this work: the project's `you/choices/` and the global `you/choices/`, and the stated preferences `wink_status` gives under `you` when their profile is on. Each records what was shown, what they chose and where they said it.
2. **Write the sheet** in the branch's work folder, `work/style.md`: one rule per line (a colour value, a type size and face, a spacing step, a word to use or avoid), each ending with the IDs of the choices or said lines it came from. A rule with nothing behind it is not written.
3. **Mark what is guessed.** A rule resting on one choice, or on two that pull different ways, ends with (guessed). Write it as a guess with `wink_record`, `op: "new"`, `type: "preference"`, `guess` and `from`, so the person sees it on the board's page about them and keeps, corrects or strikes it. A guess is never built on before they have seen it.
4. **Apply it.** Each new piece is made to the sheet, and checked against packs/content/checks/contrast-and-size.md for colour and type, and packs/content/checks/word-limits.md for length.
5. **The newest choice wins.** A choice that contradicts the sheet changes the sheet, citing the new choice; a rule never overrides a newer pick. When two rules collide on a new piece, show the person the two results side by side (two-options-side-by-side) rather than picking.

## Outcomes
None yet: shipped with the content pack, and not yet used in an idea.
