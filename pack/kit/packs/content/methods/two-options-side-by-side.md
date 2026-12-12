---
id: 01M9GY72M9190NA8RJAW72A382
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: two-options-side-by-side
---

## When to use
Use when taste decides: a look, a name, a layout or a line of copy, where no fact could settle the choice.

People pick between concrete things far better than they describe what they want, so show two and ask which.

## Steps
1. **Make two real options** on the bench, each finished enough to judge: the image, the page or the paragraph itself, never a description of it. They differ in one thing that matters and are the same in everything else; write down which thing.
2. **Show them together,** at the same size, with the same content, labelled A and B: open both files for the person, or one page holding both, and give them the paths. Under them, give your view once, in a line, with what it rests on; then let them pick.
3. **Ask one thing at a time.** One pair per question; a second pair waits until the first is answered.
4. **Keep their answer** with `wink_record`, `op: "new"`, `type: "choice"`: `about` (the one thing that differs), `a` and `b` (each a folder path, or the text itself up to 300 characters), `chosen` (`a`, `b` or `neither`), and `said`, the line where they chose, from `wink_status`'s `last_said`. Both options' bytes are kept, so what they saw opens again later.
5. **Neither** means both missed something: ask what, in one question, and make a new pair.
6. **Never turn one pick into a rule.** A guess about the person's taste needs at least two choices or said lines behind it, is written with `op: "new"`, `type: "preference"`, `guess` and `from`, and is shown to them before anything is built on it. style-sheet-from-choices gathers them.

When the choice changes something already decided, or the person picks against a check (a colour pair that fails contrast), say so once with the figure, record it with your objection (wink-land), and do it their way.

## Outcomes
None yet: shipped with the content pack, and not yet used in an idea.
