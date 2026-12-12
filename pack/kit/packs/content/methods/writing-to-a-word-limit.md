---
id: 01M9GY72MB5GR080Q8C0CWYJA4
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: writing-to-a-word-limit
---

## When to use
Use when a piece of writing has a hard length: a post, a caption, a page section, a bio, a subject line.

## Steps
1. **Write the limit down first,** with where it comes from: the channel's own limit, counted the way the channel counts (words, or characters with spaces), or a limit the person set, cited by their line. Open a test attempt whose `pass_mark` is the count, such as "at most 280 characters as wc -m counts the exact text that would be sent".
2. **Write the text** in the branch's work folder, one file per piece, for example `work/drafts/launch-post.md`, holding only the text that would go out.
3. **Count with a program,** never by eye: `wc -w` for words, `wc -m` for characters, on that file, with the raw count kept, for example `work/runs/count-1.txt`.
4. **Over the limit:** cut whole sentences that repeat, hedge or announce before trimming single words, and never cut the one fact the piece exists to carry. Count again after every cut.
5. **Close** with the count file as `output`; the pack's check, packs/content/checks/word-limits.md, says what passes.
6. **To go out:** when Wink has a tool that reaches the channel, call `wink_act` with the exact text as `payload`; it is sent under the person's grant or held as a draft in the outbox and asked. When no tool reaches the channel, the approved text stays in `work/drafts/`, and Next on the state page says "Needs you: [ct-post]" with its path and the channel.

## Outcomes
None yet: shipped with the content pack, and not yet used in an idea.
