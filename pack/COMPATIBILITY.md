# What a later WinkOS will still read

This page is for anyone who keeps a Wink folder. It says which parts of the folder's files a later WinkOS will go on reading, what may change without notice, and what an older WinkOS does when it meets files it cannot read. It ships inside the plugin as `COMPATIBILITY.md` and sits at the top of WinkOS's source.

## The promise

Your Wink folder is yours, in plain files. Within version 1 no field described below is removed or renamed. A field we mean to retire is announced here with a date at least twelve months ahead, and keeps working until then. A format number changes only when an older WinkOS would misread your files; an older WinkOS then refuses to act rather than misread.

## When this page holds

This page ships with WinkOS 1.0.0, release identity `468d6fb8ff7876a1270a8f31b4b5e62c1db7e255c04ac59312abe9a186d6dab2` (the copy identity of every file of the plugin but this page, which carries it: the sha256 of the sorted list of each file's path, mode and sha256).

The six conventions below are the ones the build plan calls the freeze; the freeze review has not been held yet, so this page describes the conventions as the code stood on 11 December 2026 and the review's date is added here when it is held. Once this page is published it changes only by adding, and each addition is dated.

## How an older WinkOS refuses a newer format

Every record in the folder starts with a header, and the header's `format` says which format the file is written in. Every file WinkOS 1.0.0 writes says format 1, and the gate (the small program on your computer that every outward step passes through) reads only format 1. When `WINK.md` or a record names another format number, the gate does not act in that folder at all, and says so in plain words: the file "says format 2, and this gate reads only format 1, so Wink will not act in this folder until a gate that knows that format is installed." A key it does not know is kept as it is and ignored, so a newer WinkOS can add fields without an older one tripping on them.

## The six conventions

| Convention | What is held | Where it is defined |
|---|---|---|
| Identity | Every item gets an ID once: a ULID, 26 characters of Crockford base32, the time in milliseconds then 80 random bits. An ID never says where a thing is, what kind it is or what state it is in. | stage 0 §3 |
| File header | Every record starts with a header between two `---` lines, one `key: value` per line, whose first five keys are, in order, `id`, `type`, `format`, `created`, `source`. A skill keeps the header Agent Skills require and carries these five under its `metadata`. | stage 0 §4; stage 1 §6 |
| Log record | One shape of line for everything the gate records, one file per writer under `log/`, each line chained to the one before by its hash (below). A kind of line, once in use, keeps its meaning; later versions add kinds, never change one. | stage 0 §5 |
| Part manifest | Anything that plugs in declares, in a file read without running it, what it reads, writes and reaches. That is `PACK.md` for a pack (its keys `name`, `version`, `slot`, `reads`, `writes`, `reaches`, `tools`, `always_loaded`), each tool's manifest under `kit/tools/`, and the table of host names in `kit/hosts.json`. | stage 7 §2; stage 2 §3, §4; stage 5 §3 |
| Unknown things | A field a reader does not know is kept and ignored. A format number it does not know is refused outright. | stage 0 §4 |
| Scope ladder | Two scopes for settings, the whole folder (`policy/settings.md`) and one project (`policy/projects/<project>.md`). The project's value wins, except that the stricter of the two always wins: a lower cap, off over on, fewer allowed, more forbidden. An idea is never a scope. | stage 7 §3 |

## A line of the log

Each line of `log/<writer>.jsonl` is one JSON object with these fields:

| Field | What it holds |
|---|---|
| `v` | The line's format, the whole number 1 |
| `id` | The line's own ID |
| `seq` | 1, 2, 3 and on within its file |
| `at` | When the gate wrote it, with milliseconds and the local offset |
| `writer` | The ID of the file's writer, one gate process |
| `source` | Who the content came from: `user`, `gate`, `model` or `outside` |
| `stamp` | How it is known: `happened`, `said`, `measured`, `read` or `guessed` |
| `kind` | What kind of line it is |
| `ref` | The ID the line is about, or `null` |
| `body` | An object whose fields depend on the kind |
| `prev` | The `hash` of the line before it in the same file; 64 zeros on the first |
| `hash` | The sha256 of the line's canonical bytes without `hash` |

Canonical bytes are UTF-8 with the object's keys sorted, no spaces, strings escaped as JavaScript's `JSON.stringify` escapes them and whole numbers only. Because each line names the hash of the one before, a line changed or removed later breaks the chain, and `wink verify` says where.

## The shapes built on the conventions

These are held as the conventions are: a later version 1 reads them as they are written here.

- **The folder's tree.** `WINK.md` (the folder's own header, with `kit`, the version of the kit in use), `kit/`, `packs/`, `methods/`, `policy/` (with `grants/`, `settings.md` and `hard-list.md`), `you/`, `log/`, `inbox/`, `outbox/`, `schema.md`, `projects/`, `handovers/`, `index/` (which can be deleted and is rebuilt), and `queue.md` once a piece of work is queued.
- **Each record type and its keys.** Every record type the gate and the kit write carries the five header keys, then its own; the kit's `schema.md` names the kinds of thing and the kinds of action.
- **A grant**, a record in `policy/grants/`: `name`, `verb`, `target`, `limit_count`, `limit_period`, `limit_amount`, `limit_unit`, `expires` and `approved_on`.
- **The settings** in `policy/settings.md`, each a header key: `host_tools_allowed`, `acts_per_day`, `acts_per_week`, `money_per_day`, `money_per_week`, `run_acts`, `idea_attempts_per_day`, `attempt_minutes`, `outbox_delay_minutes`, `unseen_targets`, `night_window`, `night_runs`, `night_acts`, `night_split`, `sample_size`, `price_floor_pct`, `run_model`, `run_turns`, `run_minutes`, `runs_at_once`, `plan_week_stop`, `backup_to`, `synced_places`; and, written only once set, `profile` (off while it is absent), `packs_off` and `methods_per_run`.
- **The state directory**, kept outside the folder (on a Mac, `~/.local/state/wink` unless `WINK_STATE` names another): `folder` (where your Wink folder is), `heads/` (the last line of each log file, so a cut or changed log shows), `policy.json` (the hash of each policy file you last approved on the board), `keys/`, `frozen` (there while everything is stopped), `seen.json` (what the host app last told the gate), `node-path` and `claude-path` (the programs the gate found), `runs/`, `claims`, `dropped`, `first-run-closed`, `restore-test`, `run.lock`, `stop`, `service.pid` and `service-errors.txt` (kept by the service that starts queued work while no app is open), and `sink/` (where the test tool keeps what it was given).
- **Added on 11 December 2026, after the gate was read whole** (stages/2-full-authority/CONTRACT.md section 19):
  - The log kind `freeze`: source `user`, stamp `said`, body `frozen` (true when outward acts were frozen, false when the freeze was lifted) and `where` (`board`). Part of the promise, as every kind of log line is: a later version reads it as written here.
  - The state directory's `board-address`: written only while `WINK_NO_BROWSER` is set, which only the saved cases set, in place of opening a browser; it holds the board's single-use address. A cases-only detail, not part of the promise.
  - `wink_status` with `open_board` answers `board_opened` (true or false) and `note`, and never the board's address; its answer also carries `undo_say`, one sentence for the model. Neither is among the fields listed above, so neither is promised.
  - A refund's arrival from the store carries `skus`, the identifiers of the products it is for. Not promised: the store's adapter waits on the platform the owner has not yet named.
- **Added on 11 December 2026, after the real host's reading of "only the person says yes"** (stages/YES-READING-2026-12-11.md):
  - The log kind `board.entered`: source `gate`, stamp `happened`, one line each time something enters the board with its single-use address, written before the board lets it in. Its body is `browser_opened` (true when the gate opened a browser on that address, false when the address was printed in a terminal) and `agent` (the user-agent the request gave, control characters removed, at most 80 characters). It never holds the address, its token or the board's cookie; the time is the line's own `at`. Part of the promise, as every kind of log line is: a later version reads it as written here.
  - The state directory's `board-refused`: the day's count of tries to enter the board that it refused (a used, unknown or stale address, another host or another origin), one line `<yyyy-mm-dd> <count>`, never a log line each. Not part of the promise.
  - `wink_setup`'s answer no longer names the state directory (it carried `saved`, the path of the state directory's `folder` file); it now carries `same_message`, one sentence for the model, and `character` when the message that asked for set-up was the session's first. None of these is among the fields listed above, so none is promised.
- **Added on 11 December 2026, after the owner's answer 7** (stages/OWNER-ANSWERS-2026-12-11.md: the board opens by itself when something waits):
  - The setting `board_opens_by_itself` in `policy/settings.md`, `on` or `off`, written only once set and on while it is absent. While it is on, the gate opens the board in the person's own browser by itself when a record waits for the person's approval or a knock waits for an answer, only in a session the person is in, and at most once in ten minutes. A project's own settings can only turn it off. Part of the promise: a later version reads it as written here.
  - The state directory's `board-opened` (when the gate last opened the board by itself) and `board-opening` (there while one gate is opening it). Not part of the promise. While `WINK_NO_BROWSER` is set, an opening by itself writes `board-address` as an opening on request does.
  - When something waits, the answers of `wink_record` and `wink_act` carry `board_opened` (true or false) and `board_note`, one sentence for the model, and never the board's address. Neither is among the fields listed above, so neither is promised.
- **Added on 11 December 2026, after the owner's answer 8** (stages/OWNER-ANSWERS-2026-12-11.md: no money unit until the person sets one):
  - The setting `money_unit` in `policy/settings.md`: the currency the spending limits `money_per_day` and `money_per_week` are counted in, a short code of three to five letters, upper-cased; written only once the person sets it on the board, and none while it is absent. Only the whole folder's settings set it; a project's own file cannot name another. Part of the promise: a later version reads it as written here.
  - A new folder writes `money_per_day` and `money_per_week` as `0`, with no unit. A folder written before this, whose limits name a currency after the amount (`0` and a three-letter code), keeps them as written, and while `money_unit` is absent its unit is read from them. Both forms are part of the promise.
  - A tool names its own unit in its manifest's `consumes`. A spend in a unit other than the folder's is refused, never converted; with no unit chosen, a spend counts against a limit of 0.
  - A tool with no unit of its own, such as the kit's store, says `folder` in `consumes`: it spends in the folder's unit, and while none is chosen its spends count against a limit of 0. Part of the promise: a later version reads `folder` there as written here.
- **Added on 11 December 2026, after the owner's answer 16** (stages/OWNER-ANSWERS-2026-12-11.md: a decision with an objection waits for the person's next line):
  - A decision whose call carries an `objection`, or a premise that is a sentence beginning "Assumed:", is not recorded at once. It is kept as a record of type `proposal`, at `projects/<project>/ideas/<idea>/waiting/<id>.md`: the five header keys, then `idea` (the idea's ID) and `of` (`decision`); under the headings What Wink would record, Options shown, Premises, Objection, Comes back if and Waits for. A proposal is never a decision: nothing counts it as one, and nothing may name it as a premise. The host's own file tools may not write under `waiting/`, as under `decisions/`. Part of the promise: a later version reads it as written here.
  - Its `record.written` line (by `wink_record`, type `proposal`) carries `idea`, `proposal_sha256` (the hash of everything the decision would say, so the same call asked again finds it), `question_sha256` (the hash of the idea's folder path and the sorted options, the question it answers), `objection` (true or false), `assumed` (how many "Assumed:" premises) and `said` (where the person chose, or null); never its words, which stay in its file and its kept version. Part of the promise.
  - Every decision's `record.written` line now carries `question_sha256`; one recorded after it waited carries `proposal` (the proposal's ID) and `basis` (the ID of the person's typed line that answered it). A proposal stays open until a decision recorded after it names it, or answers the same question in its idea. Part of the promise; a decision line written before this carries none of the three, and a later version reads it as it was.
  - `run.ended` carries `decisions_waiting`, the IDs of the proposals that run made that still wait, and a run that made one and did not finish ends `parked`. Part of the promise, as every kind of log line is.
  - `wink_record` answers a decision that waits with `recorded: false`, `proposal`, `path` and `waits`, one sentence for the model; and `wink_status` answers `waiting_for_you` with `ideas` or `idea`: what waits for the person, each with its `kind` (`knock`, `decision`, `duty`, `interest`, `packs` or `outside`) and `what`, a sentence. Neither is among the fields listed above, so neither is promised.
  - A premise written as a word naming a record's type and then its ID ("attempt 01…") is kept as the bare ID when the ID names a record of that type. Nothing on the record changes shape.
- **Added on 12 December 2026, the thinking page, a beta** (stages/9-beta-thinking/CONTRACT.md; the owner's answers 22 to 25): the beta carries no compatibility promise and may change or go in any release, without notice. Nothing in your folder depends on it, and it is off unless you ask for it. None of these is part of the promise: `pack/beta/`; the skill `wink-think-page`; the command `wink think`; `wink_record` with `op` `page` and its answer; `kit/think-page-phrases.txt`; the folder `thinking-page/` it writes in an idea's folder and the recording and outcome files there; the state directory's `beta/thinking/` (`running.json`, `stop-why`, `engine.log`, `media/`, `voices/`); the setting `WINK_BETA_WEB`, which only the saved cases set; and the log kinds `beta.thinking.started` (source `gate`, stamp `happened`, `ref` the idea, body `asked` and `session`) and `beta.thinking.ended` (source `gate`, stamp `happened`, `ref` the idea, body `ended`, and `recording`, `outcome` and `outcome_sha256` when a session was kept). A later version may read these differently, or not at all.
- **`queue.md`**: one line per piece of work, three fields separated by ` | `: `when`, `idea` and `work`.
- **A shared method's fixed form**, `<name>.method.md`: the five header keys and `name`, then exactly three headings, with only paragraphs and lists under them, no fenced code, no HTML, no link but `https:`, and at most 4,000 characters.
- **Wink's tools**, as the host app sees them: `wink_status`, `wink_setup`, `wink_act`, `wink_approve`, `wink_record`, `wink_bench` and `wink_hook`. The answer fields a caller relies on are those `wink_status` gives (`folder`, `format`, `kit`, `gate`, `node`, `grants`, `frozen`, `acts`, `last_said`) and those each tool's own description names.

## Not promised

These may change in any release, without notice, because nothing in your folder depends on them: the board's look (the page Wink opens in your browser); the check-up's wording (`wink doctor`); the text of the skills; Wink's character and first run, the words it uses to introduce itself; internal module names inside the plugin; and line counts or sizes of its parts.
