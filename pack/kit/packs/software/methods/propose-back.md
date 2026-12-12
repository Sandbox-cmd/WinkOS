---
id: 01M9GY72M0NQYFHM1G3N1XQW0H
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: propose-back
---

## When to use
Use when a tested, reviewed change is ready to go back to the person's own repository as a branch they can merge.

## Steps
1. **Check it is ready.** The branch's test is won (two supported runs of one sealed plan and an agreeing check), or the person asked for the change now; and review-a-diff agreed. If not, say which is missing and do that first.
2. **Make the patch fresh.** Call `wink_bench` with `op: "propose"` and `branch`, the change branch (never the branch that keeps the runs). If `original_changed` is true, stop as review-a-diff says.
3. **For a repository on this computer,** call `wink_act` with `verb: "propose"`, `target` the scheme repo: followed by the repository's absolute path, then #wink/ and the bench branch's ID (for example repo:/Users/someone/code/app#wink/01M9…), `summary` one line, and `payload` the `proposal` path the bench gave. The local-repo tool builds a commit from the repository's current commit with your change, in a private index of its own, and creates that branch only if no branch has the name. The working files, the staged work and the branch the repository is on are never touched. Nothing leaves the computer and the branch can be deleted again, so it goes without a grant.
4. **Read the answer.** `done` means the tool read the branch back. A refusal names why: the path is not a repository, the branch exists, the repository is on that branch, or its files changed since the copy. Say it in one line and fix the cause; never retry the same act unchanged. If the answer says Wink has no tool for repo:, the software pack is not pinned on the board, or this release does not carry local-repo: keep the patch, write under Open that the change waits for the pack, and do not ask the person to apply the patch by hand.
5. **For a private GitHub repository the person made for Wink,** use github-file instead: `wink_act` with `verb: "publish"`, one file per act, target gh: then the owner and repository, #wink/ and a branch name, then : and the file's path. The file goes to GitHub, so it needs their grant; without one, the act is held as a draft and they are asked (a knock). Keep this to a few files. With no such repository, or no key stored for it, write under Next "Needs you: [sw-repo]".
6. **Land it** (wink-land): Known gains the branch's name and what it holds. Merging it is their decision, so Next says that they can merge it, as a plain line with no hand-step ID. Record nothing as merged until they say so.
7. **Taking it back:** `wink_act` with `verb: "undo"` and `undoes` the propose's key deletes the branch while it still points at Wink's commit. Once they have added a commit of their own, the undo is refused and their work stands.

## Outcomes
None yet: shipped with the software pack, and not yet used in an idea.
