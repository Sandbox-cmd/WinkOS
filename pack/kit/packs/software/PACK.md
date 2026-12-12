---
id: 01M9GY72KXSFDBDG5QFZR86SD0
type: pack
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: software
version: 1.0.0
slot: domain:software
reads: projects/*/ideas/*
writes: projects/*/ideas/*/branches/*/work
reaches: gh:, repo:
tools: github-file, local-repo
always_loaded: 0
---
## What Wink does
Wink changes your software the careful way and hands the change back as a branch you can read and merge. It works on the bench, a private copy of the files the change needs that it can put back exactly, so your own folder is never written while it works.

- **Test-first change.** Wink writes a test that fails because of the problem, then makes the smallest change that turns it green, and runs every test of the project again from a clean copy.
- **Review a diff.** A fresh helper reads the change itself, line by line, against the pass mark (the line saying what counts as success) that Wink sealed before it started, and never Wink's own account of it.
- **Propose back.** The change arrives in your repository on this computer as a new branch named wink/ and a short ID. The files you are editing, the work you staged and the branch you are on stay exactly as you left them. Wink can also put a few files on a new branch of a private GitHub repository you made for it, once you grant that.

This pack loads only once Wink's tool for repositories on your computer is part of your copy of Wink; until then none of its methods is offered.

## By hand
- [sw-setup] Set up what the project's tests need and the bench lacks: install its dependencies, start a service it calls, or provide a key. By hand because Wink installs nothing on your computer.
- [sw-repo] Make the private GitHub repository Wink proposes into, and store its access key where Wink asks. By hand because making an account and typing a secret are steps Wink never takes for you.

Merging the branch is your decision, not a step.

## Done looks like
A tested change on a new wink/ branch of your own repository:

- the new test failed before the change and passed after it, and both runs' output is kept;
- the project's whole test suite passed in a run started from a clean copy of the change, its output kept;
- a fresh-eyes review of the change agreed with it;
- your working files, your staged work and your current branch are byte for byte as they were.
