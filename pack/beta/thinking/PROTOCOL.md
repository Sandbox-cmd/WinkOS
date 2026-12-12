# The live thinking page: what travels between the engine and a page

This is the beta's copy, kept in the pack beside the engine it binds; the sketch's original stays in `sketches/thinking-page/live/`.

Round three of the thinking-page sketches, 12 December 2026. The first four sketches were films:
every piece was placed by a script written in advance. This round is live. A small engine on this
Mac talks to the model; the model sends small typed pieces; a page draws each piece the moment it
arrives. The same stream can be drawn by any number of different pages, so the look can be judged
apart from the engine. This file is the agreement between them. The engine may add to it, never
change it; a page ignores what it does not know.

## How a page gets the stream

- `GET /events` is a server-sent event stream. Each `data:` line is one JSON object, an event.
- `GET /events?replay=<name>&speed=<number>` plays a recorded session from `recordings/<name>.jsonl`
  with its own timing (speed 2 is twice as fast). A page behaves the same live or replayed.
- `POST /say` with `{"text": "..."}` is the person speaking. A page offers one quiet field for it.
  (In the product he types in the terminal; the engine also takes `node say.mjs "words"`.)
- `POST /mark` with `{"act": "strike" | "pick" | "take" | "doubt", "id": "<piece>"}` is the person's hand on
  the page itself: they click or drag a piece and the board answers. The engine sends it back as an
  event by `you` with `from: "hand"`, and tells the model. `take` turns one of Wink's pale offers
  (a guess, a direction, a rough) into something the person holds.
- `GET /media/<file>` serves a photograph the engine fetched and saved. A page loads nothing from
  any other place: no font, script or picture from the network.

## What every event carries

`n` (its number in order), `t` (milliseconds since the session began), `type`, and `by`:
`"you"` for the person, `"wink"` for the model. Wink's events may carry `voice`: `"thinker"`,
`"skeptic"` or `"scout"`, for a page that wants to show them as different presences.
Pieces carry an `id`. `on` names the piece or direction a piece belongs with. A page decides where
things go: the model sends no positions.

## The events

| type | fields | what it is |
|---|---|---|
| `say` | `id`, `text` | The person's words, exactly as typed. Made by the engine, never by the model. |
| `turn` | `state`: `"thinking"` or `"yours"` | Whose move it is. |
| `status` | `text` (a verb and a thing, eight words at most; empty clears it) | What Wink is really doing now: "reading two pages on ferns". |
| `reserve` | `id`, `kind` (the type that is coming), `on` | A piece has begun to arrive and is not whole yet. Its place can be held. |
| `direction` | `id`, `name` (two to five words) | One way the idea could go. There are usually two or three, and they are rivals. |
| `note` | `id`, `kind`, `text` (seven words at most), `on`, `stance` | A thought. `kind` is `angle`, `question`, `risk`, `guess`, `fact` or `try`. `stance` is `for` or `against` when it argues about a direction. |
| `link` | `id`, `from`, `to`, `kind` (`supports`, `cuts`, `leads`), `label` (three words at most) | Two pieces belong together, and how. |
| `strike` | `id` (the piece struck), `why`, `from` | A piece is crossed out. It stays readable. |
| `firm` | `id` (the piece), `because` (the piece that settled it) | A guess became solid. |
| `doubt` | `id` (the piece), `why` | A piece is now in question. |
| `photo` | `id`, `src`, `caption`, `credit`, `license`, `source`, `on` | A real photograph, fetched by the engine and served from `/media/`. |
| `clip` | `id`, `title`, `site`, `date`, `quote` (25 words at most), `url`, `checked`, `on`, `stance` | Real words from a real page. `checked` is true only when the engine opened the page itself and found the quote there. |
| `number` | `id`, `value`, `what` (eight words at most), `site`, `url`, `checked`, `on`, `stance` | A figure with where it came from. |
| `chart` | `id`, `title`, `unit`, `bars` (a list of `label` and `value`), `basis`, `site`, `url`, `on` | A small chart. `basis` is `found`, `guess` or `yours`. |
| `draw` | `id`, `svg`, `caption`, `on` | A picture the model drew as SVG, already cleaned by the engine. Any view box; a page scales it. |
| `lean` | `to` (a direction), `why` | Which way the whole board leans now. It can change sides. |
| `ask` | `id`, `text` (ten words at most) | Wink asks the person one thing. |
| `pick` | `id` (the direction or rough chosen), `from` | The person chose. |
| `rough` | `id`, `name` (four words at most), `svg`, `of` | A quick rough version of the chosen direction. Three or four arrive. |
| `take` | `id` (the piece), `from` | The person took one of Wink's offers as their own. |
| `go` | | The person said go. The thinking ends here; in this sketch nothing is built. |

## The honest marks, which every page keeps

1. The person's words appear exactly, in a treatment that is theirs alone. Nothing of Wink's is
   ever dressed as theirs.
2. An event with `by: "you"` and `from` (the `say` it came from) is the person's mark: a strike,
   a note, a pick. It lands at once and looks like theirs. A `note` by `you` carries words taken
   from their line and nothing else.
3. A `note` of kind `guess` looks like a guess until a `firm` arrives for it.
4. A `clip` or `number` with `checked: false` looks unchecked. A `chart` says its basis.
5. A photograph shows its credit. A clip shows its site.
6. Nothing is invented to look real. There is no made-up evidence on a live page.

## The two acts

First the map: directions, thoughts, evidence, the case for and against, the person's marks. When
the person picks a direction, the roughs: three or four quick versions of it, and they pick one.
Then they say go, or keep thinking. Nothing is built until go.

## A page with no engine

A page opened with `?file=<address of a .jsonl>` fetches that file and plays it with its own timing,
and hides the field for speaking. This is how a page is looked at before the engine runs:
`pages/<name>.html?file=../sample/hand-made.jsonl`. The hand-made sample is thin and its evidence is
marked as stand-in; real recordings from the engine land in `recordings/`.

## Added by the engine

Additions only; nothing above is changed. A page that ignores all of this still works.

- **`release`** (`id`, `why`): a place held by `reserve` will not be filled (the line was broken or
  failed a check, a photograph was not found, a quoted page was gone, the turn ended). A page lets
  the held place go.
- **`session`** (`state: "new"`, sent with `n: 0`, never recorded): a new session began on the engine
  (after ten idle minutes); its events start again at `n: 1`. Sent only to live pages already connected.
- **`reserve`** is sent for any piece whose `type` and `id` can be read while its line is still
  arriving, so notes and directions get one too; `kind` may also be `photo`. For `clip`, `number` and
  `photo` the place is held while the engine checks or fetches, which takes up to six seconds.
- **`clip` and `number`** carry `check`: what the engine's own check found, in words ("found on the
  page", "not found on the page", "page refused the engine (403)"). A `number` also carries `quote`:
  the sentence on the page that holds it; it is `checked` only if that sentence is on the page and
  holds the figure. A clip or number whose page is gone (404) or cannot be reached is not sent.
- **`photo`** carries `look`: the words the engine searched Wikimedia Commons for.
- **A direction's face**: the first `draw` or `photo` whose `on` is a direction's id is that
  direction's face. The engine sends a `draw` for every direction (a small scene of that way of
  doing it), usually four to nine seconds after the direction itself; a page may rely on it.
  Photos of things are sent `on` the person's line or a note, so a direction's face is normally drawn.
- **Pictures come from a drawing hand**: every `draw` and `rough` is made by a separate drawing
  process and carries `voice: "thinker"` (the thinker names; the hand draws). All the roughs of one
  direction share one frame, `viewBox="0 0 180 240"`, and differ in idea.
- **Fewer words**: a first turn holds at most about eight notes from Wink and later turns about
  four; at most three clips, three numbers and one chart a turn; clip quotes aim at twelve words or
  fewer. `status` is sent when what is being done changes (once for searching, once for reading
  pages, once for checking quotes, once for photographs, and once per drawing).
- **`voice: "scout"`** comes from two processes in turn: one searches and names pages; the engine
  opens those pages itself; the other quotes from what the engine opened.
- **Timing**: `ask` is held to the end of the turn (one a turn at most); `go` is always the last event
  of its turn, with no `turn` after it. The person's marks from their line come first in a turn.
- **`POST /mark` with `act: "pick"`** starts a turn when none is running (the roughs come for a
  direction picked by hand); `strike`, `take` and `doubt` are told to the model at the next turn.
- **`GET /events?replay=<name>`** also finds recordings in `scratch/thinking/recordings/` (not kept
  in git) and the sample (`replay=hand-made`). `GET /recordings/<name>.jsonl` serves either folder.
