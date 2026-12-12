# WinkOS

WinkOS needs Node 20 or later on this computer. If you do not have it, install it from [nodejs.org](https://nodejs.org/en/download), then restart the Claude app.

WinkOS adds Wink to Claude Code: a partner that keeps your ideas in one folder of plain files on this computer and works on them with you. Every outward step, such as sending something, paying or publishing, passes through the gate: a small program on this computer that logs each one and holds any you have not said yes to, except the beta thinking page, which is off unless you ask for it, and which while it runs sends search words made from your idea to web search and to Wikimedia Commons and opens the pages it quotes.

## Add it

In the Claude desktop app, open Claude Code. Type `/plugin marketplace add` followed by where this folder's copy lives, then `/plugin install winkos@` followed by that copy's name. A copy built on your own computer is named `winkos-local`, so you type its folder's path and then `/plugin install winkos@winkos-local`. A public copy, if its maker publishes one, is named `winkos`: you would type its address and then `/plugin install winkos@winkos`.

## The first thing to say

Type "Please set up WinkOS for me." Wink makes a folder called Wink in your home folder, tells you what it does on its own and what waits for you, and asks what you are thinking about.

## What it does without asking, and what waits

Without asking, Wink reads what you show it and works on copies in your Wink folder, where any change can be put back. Anything that leaves this computer, costs money or cannot be undone waits for your yes, given in the app's own prompt or on the board, Wink's page in your browser, except the beta thinking page, which is off unless you ask for it, and which while it runs sends search words made from your idea to web search and to Wikimedia Commons and opens the pages it quotes. A new folder starts with no yes given and a spending limit of zero. What you write in the app also goes to Anthropic, who run its AI model, as it does without WinkOS.

The thinking page is a beta, off unless you ask for it (type `wink think` in a terminal, or ask Claude for "the thinking page"): a live page in your browser where several voices of Claude think one idea through; while it runs, search words made from your idea go to web search and to Wikimedia Commons, and the pages it quotes are opened from this computer. It may change or go.

## Where it stands

This is a release candidate, version 1.0.0. The first stage of its build was closed for Claude Code only, and no later stage has yet passed the test it set itself. It has run in Claude Code on the Mac it was built on. In Cowork, its check on the app's own tools has not yet been seen working, and nobody new to it has installed it yet. The checks that test it, and the pages that say what each stage showed, are kept with its source, not in this package.

Licensed under the Apache License 2.0; see `LICENSE`.
