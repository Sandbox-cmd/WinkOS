---
name: wink-resume
description: "Use when picking an idea up cold: a new session, 'pick up', 'continue', 'where was I with', or an idea named after a gap. Gets back to work within two minutes from the folder alone (the state page, open attempts, recent decisions), never from an old conversation."
metadata:
  id: "01M9FJBQRSZJ3KKYSFTN6BKZ9S"
  type: skill
  format: "1"
  created: "2026-12-10T12:52:00.000+04:00"
  source: gate
---

# Picking an idea up cold

The folder is the memory: an idea that lives only in an old conversation is lost with it. Resume from the files alone, working again within two minutes.

1. **Load the idea.** Call `wink_status` with `idea` set to the idea's name as the person gave it, and `ideas: true`, in one call. If Wink holds no idea by that name, call it with `ideas: true` alone, match the person's words to a `name` (if they fit more than one, take the most recently touched and say which you took), then call it again with `idea` set to that name.

2. **Work from the answer.** Read its `answered` first: the person's yes or no to each act an earlier run asked for, and what became of it. Never ask again for an act answered no, nor send again one answered yes; put what became of each on the state page. Then its `waiting_for_you`: what waits for the person. A `decision` there is one Wink objected to and has not recorded; say the objection again in a sentence, ask for their answer, and make the same call again only once they have answered it. Its `context` gives in full, while they fit, the state page, the brief, each open attempt with its sealed plan, each flagged decision with what it rests on, and the spark, the person's own first words; `pointers` names the rest by path and size; `ideas` gives each open attempt's age; `you`, when it is on, is how the person likes Wink to work. Do not open again a file the answer gave in full. Open a pointer only when the next step needs it, and the brief only if Next is unclear or contradicts itself. Never use old conversations, transcripts or memory notes: they are not the record. Edit only the state page's body: the header carries the record's ID, and without it the page is no longer the record.

3. **Snapshot first.** Before touching a branch (an open attempt's, or the one Next works on), call `wink_bench` with `op: "snapshot"`. `changed: true` means an earlier session left work there unsaved: say so in one line, and look at what changed before building on it; if you cannot tell whether it was meant, note it under Open on the state page.

4. **Settle each open attempt** before starting anything new. Read the attempt file and look in its branch's `work/`:
   - if the work ran and its raw output is there, close it as wink-attempt says, with the verdict the output supports;
   - if it never ran, close it with `wink_record`, `op: "close"`, `done` and `result` saying what the files show, a `next`, and the verdict its mode takes: a test or ratchet `did-not-run`, with `lands: "no change: it did not run"`; an exploring attempt `none`, its only verdict.
   Never invent a result for work you did not see. An attempt left open looks like work in progress to every later session and handover.

5. **Check the page is current.** List `attempts/` and `decisions/` in the idea's folder; a record newer than `state.md` means the page is behind. Fold it in (wink-land) before acting on Next.

6. **Say the next step in one line, then take it at once:** open the attempt, take the snapshot, make the branch. A recap delays the work.

If the next step begins "Needs you:", ask the person for exactly that, in one sentence, and meanwhile take the next step that does not wait on them.

To take back something Wink did (a branch it put in a repository, a file it sent), find it under `undoable` in `wink_status` and pass its `undo` to `wink_act` exactly as listed; never undo it by hand or through git.

Example. The person writes: "Pick up shopping list in aisle order." `wink_status` lists one open attempt, 2,950 minutes old; Next reads "Test: sort next week's list with the photographed aisle map." The snapshot says `changed: false` and `work/runs/` holds no output, so you close the attempt `did-not-run`, `result: "the session ended before the sort ran"`, `next: "continue"`. You say "Next: rerun the aisle-map test" and open it with `repeat_of` the closed attempt's ID, so the same sealed pass mark applies.
