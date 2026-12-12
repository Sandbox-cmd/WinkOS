# WinkOS

**An early test copy. It is not a finished release: it may change, and parts of it have been seen by nobody but its maker.**

WinkOS adds Wink to Claude Code: a partner that keeps your ideas in one folder of plain files on your computer and works on them with you. A new idea is talked through first, and nothing is made until you say go. Every outward step, such as sending something, paying or publishing, passes through the gate: a small program on your computer that logs each one and holds any you have not said yes to.

## What you need

- A Mac. It has run nowhere else yet.
- Claude Code, version 2.1.341 or later.
- Node 20 or later ([nodejs.org](https://nodejs.org/en/download)).

## Try it

```
cd ~ && git clone https://github.com/Sandbox-cmd/WinkOS.git
cd ~/Desktop && claude --plugin-dir ~/WinkOS/pack
```

Then type:

```
Please set up WinkOS for me.
```

Wink makes a folder called `Wink` in your home folder, tells you what it does on its own and what waits for you, and asks what you are thinking about. Tell it a rough idea, starting "I've been thinking".

After that, start each session from inside the Wink folder:

```
cd ~/Wink && claude --plugin-dir ~/WinkOS/pack
```

## What it does without asking, and what waits

Without asking, Wink reads what you show it and works on copies in your Wink folder, where any change can be put back. Anything that leaves your computer, costs money or cannot be undone waits for your yes. A new folder starts with no yes given and a spending limit of zero.

What you write in Claude Code also goes to Anthropic, who run its AI model, as it does without WinkOS. WinkOS itself sends nothing anywhere: no telemetry, no account, no server. The one exception is the beta thinking page below, and only while you have asked for it.

## The thinking page (beta)

A live page in your browser where several voices of Claude think one idea through with you: rival directions, each with a drawn picture, real photographs, and quotes and figures from real pages that are opened and checked. You can move around the board, strike a direction, and pick one.

It is off unless you ask for it, each time. Once Wink has an idea of yours, ask Claude for "the thinking page", or run this from your Wink folder:

```
node ~/WinkOS/pack/gate/wink.mjs think
```

What to know before you do:

- While it runs, search words made from your idea go to web search and to Wikimedia Commons, and the pages it quotes are opened from your computer.
- It runs several extra Claude sessions on your own Claude plan. In the maker's own sessions a turn used about 7 US cents' worth, by Claude Code's own figures.
- A go typed in the page makes nothing. Wink starts making only after you type go in the terminal.
- It is a beta: it may change or go.

## Where it stands

Version 1.0.0, a release candidate. It has run in Claude Code on the Mac it was built on. The first stage of its build was closed; no later stage has yet passed the test it set itself. It has had no legal review. Treat it as a thing to try, not a thing to rely on.

To see how it is doing on your machine, run this from your Wink folder: `node ~/WinkOS/pack/gate/wink.mjs doctor`

## Telling the maker what you found

What helps most: what you typed, what Wink did, and what you expected instead. Anything that surprised you, and any question Claude Code put on your screen.

Licensed under the Apache License 2.0; see `LICENSE` and `NOTICE`.
