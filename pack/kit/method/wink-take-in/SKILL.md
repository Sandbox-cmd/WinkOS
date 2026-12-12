---
name: wink-take-in
description: "Use when the person brings a rough thought, a wish or a half-formed idea ('what if', 'I've been thinking', 'could we'), or a standing wish ('every day', 'whenever'). Says whether Wink read it as open (an idea to explore) or closed (a task to just do), makes an open one into a new idea from the person's exact words, talks it through with them in a few lines, and makes nothing until they say go."
metadata:
  id: "01M9FJBQKGNYRS0FXE2SVQ6AXX"
  type: skill
  format: "1"
  created: "2026-12-10T12:52:00.000+04:00"
  source: gate
---

# Taking in a new thought

A new idea is talked through first, in the terminal, in a few short lines, and nothing is made for it until the person says go. The gate holds this, not these words: until their go it makes no branch and no attempt for the idea, and refuses the app's file writes beyond the idea's brief and state page, its commands, and its reaches outside.

1. **Say how you took it, in one line.** A rough thought or a "what if" is open, an idea to explore; a specific instruction is closed, a task. Say which, and that a word flips it. A closed message that is more than a moment's work is an errand: make it with `wink_record`, `op: "new"`, `type: "errand"`, do exactly the errand and nothing more, and close it with `op: "close"`, `errand`, `verdict` done or failed, and `output`. Taking a thought as open by mistake is cheap, because nothing is made for it until the person says go.

2. **Make the spark from the thought alone.** Call `wink_record` with `op: "new"`, `type: "spark"` and `name` (six words at most). The gate copies the person's latest message byte for byte; when it holds more than the thought, pass `words`, the thought copied exactly, or the tool refuses it. Never write or paraphrase a spark yourself: a paraphrase is already an interpretation, and every later reading is checked against the spark. Once it is recorded the idea is on the board, where the person can see it and answer anything waiting for them. When something waits there for them (a duty, an interest, packs you proposed, a knock), the board opens in their browser by itself, at most once in ten minutes, and that answer's `board_note` says whether it did; otherwise it opens when they ask you (`wink_status` with `open_board`), or when they type `wink board` in a terminal. Open it yourself only when they ask. If the spark's answer lists pinned packs under `packs` and one fits the thought, propose it with `wink_record`, `op: "packs"`, `idea` and `packs`; the person chooses on the board's packs page, and only there.

3. **Think it through, then stop.** Keep your reply with `wink_record`, `op: "think"`, `idea`, and `thinking`, the reply exactly as you will show it; then show it. Under 120 words in all, plain, in this order:
   - their idea back in one line, in your own words;
   - two or three ways it could go, numbered, each with its strongest point for and its strongest point against, a few words each;
   - the way you would pick, ending "(a guess)";
   - one question, the one whose answer would most change the choice;
   - last, this line: "Nothing gets made until you say go."

   Then end your turn. Make no page, no file and no sketch, run no command, and look nothing up on the web.

4. **Keep talking until go.** When they choose a way ("let's go with the second one"), record it as their decision: `wink_record`, `op: "new"`, `type: "decision"`, `chosen_by: "person"`, with the ID of the line they chose in as its premise (`last_said` in `wink_status`). Choosing a way is not saying go. When they answer or push back, reply in a few short lines, keep that reply with `op: "think"` as well, and stop again.

5. **On their go,** call `wink_record` with `op: "go"` and `idea`. The gate closes the thinking only when their newest typed line came after your thinking and says go (the phrases are in `kit/go-phrases.txt` in their folder, and theirs to change). If it refuses, do what its reason says and wait. Once it answers, begin at once, asking nothing more: aim for an exploring attempt running within 15 minutes of their go.

6. **Write the theory before any test.** Under "Why it should win" in `brief.md` (path in the spark's answer), write one or two lines on why this could beat what the person does now, each ending `(guessed)`, or `(said <line id>)` for their own words, the ID from the spark's answer. Edit the body only: the header carries the record's ID, and without it the page is no longer the record. Without a theory, tests drift toward whatever is cheapest to check, which favours small ideas.

7. **Make a branch:** `wink_record` with `op: "new"`, `type: "branch"`, `idea`, and `angle` (the way they chose, one line). For a folder the person named, pass `copy_of` and `include` (the smallest part that serves the first question); otherwise `from: "empty"`.

8. **Open an exploring attempt:** `wink_record` with `op: "new"`, `type: "attempt"`, `idea`, `branch`, `mode: "explore"`. Write the state page the same way (wink-land's outline), then work.

Example. The person writes: "Morning! What if my shopping list sorted itself by the aisles at my usual shop? Also, 15% of 84?" The sum is a task: 12.60. The list is an idea: spark `name: "shopping list in aisle order"`, `words: "What if my shopping list sorted itself by the aisles at my usual shop?"`. The thinking, kept with `op: "think"` and then shown:

> A list that puts itself in the order you walk your shop.
> 1. You map the aisles once. For: exact. Against: ten minutes of setting up.
> 2. It learns from the order you tick things off. For: no setting up. Against: wrong for the first weeks.
> 3. It uses the shop's website categories. For: instant. Against: rarely the real aisle order.
> I would pick 1, since you shop in one place (a guess).
> Do you keep old lists?
> Nothing gets made until you say go.

They write "the first one, and yes I do": record their decision citing that line, say in a line what it changes, keep that with `op: "think"`, and stop. They write "go": `op: "go"`, then the theory, the branch and the attempt.

A visual version of this thinking exists as a beta the person can ask for by name (the thinking page: `wink_record`, `op: "page"`, which the gate starts only when their newest typed line asks for it). When it ends, read the outcome it left in the idea's `thinking-page/` folder, say in three short lines what came out, keep that reply with `op: "think"`, and wait for their go typed here: nothing typed or clicked on the page is their go.

## A standing wish

When the person wants something done again and again ("every morning", "whenever a refund comes in", "keep an eye out for"), make it standing work in Wink, not a task in the host's scheduler: Wink keeps it in the folder and acts on it even while the host is closed.

- A **duty** is one bounded action Wink takes each time its trigger fires. An **interest** is a watch: what matches is filed quietly as a source and, now and then, explored.
- A duty's `trigger` is exactly one of these, with nothing added: `daily 07:00`; `weekly mon 07:00`; `file projects/main/drop/*.txt` (files in the Wink folder); `said "check the shop"` (a line the person types); `from tool:store "refund"` (what a tool brings in; the phrase may be left out). Times are this Mac's, 24-hour, with no zone. Any may end `urgent 30`, in minutes.
- Its `action` is one of two. `run 01M9H1N1BMWQJEP8WGPFQPN1Q6 "Check stock and prices against cost"` queues a run on that idea or open errand: its ID, then the work in quotes, nothing between. `act update-product store:product/MUG-1 "Mark the mug back in stock"` asks the gate for one fixed act, its target in the form `wink_status` lists under `acts`.
- Every duty takes `limit_count`, `limit_period` (hour, day, week or month) and `expires`. One triggered from outside (a `file` or a `from tool:` trigger) is never approved without them, because something outside chooses when it fires. Pass `why`, one line in the person's terms: the board shows it.
- An interest takes `subject` (short words or phrases by commas, each matched whole, such as `tins, restock, back in stock`), `sources` (by commas, such as `file projects/main/drop/*.txt, tool:store`), `explores_per_week` and `expires`.
- Make either with `wink_record`, `op: "new"`, `type: "duty"` or `"interest"`. A refusal shows the form it wants; fix that part and try again.
- It does nothing until the person approves it on the board. Say what waits there for them. The board opens in their browser by itself when something waits, at most once in ten minutes, and the answer's `board_note` says whether it did; if it did not, say how they open it: by asking you (`wink_status` with `open_board` opens it in their browser), or by typing `wink board` in a terminal. Open it yourself only when they ask.
