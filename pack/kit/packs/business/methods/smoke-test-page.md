---
id: 01M9GY72MN4FNCX5H6115GPW1Y
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: smoke-test-page
---

## When to use
Use when the question is whether people want something enough to act: a page that describes the offer and counts who takes the next step.

## Steps
1. **Seal the test before the page exists.** Open a test attempt: `assumption` (who wants it, and how much), `test` (who will see the page, how many, and how they arrive), and a `pass_mark` holding a number and what it is counted out of, such as "at least 5 of 100 visitors leave an email".
2. **Write the page** on the bench, in the branch's work folder, for example `work/page/index.html`: what the offer is, for whom, and one next step (leave an email, join a list). It says plainly that the offer is not yet available, and asks for nothing beyond that one step; it never takes money (price-test-with-a-floor says how a price is shown). Count its words with writing-to-a-word-limit's way where a channel limits them.
3. **Place the draft with the github-file tool,** calling `wink_act` with `verb: "publish"`, one file per act, target gh: then the owner and repository the person made for Wink, #wink/ and a branch name, then : and the file's path. The file goes to GitHub, so it needs their grant; without one, the act is held as a draft and they are asked (a knock). A private repository listed as unseen keeps it out of sight; it is still not before anyone.
4. **Ask for the hands.** Under Next: "Needs you: [bt-account]" for a page host or a form service if the test needs one, "Needs you: [bt-pay]" for anything that costs money, and "Needs you: [bt-show]" to put the page before people. Each is a gate: show the risks' levels first.
5. **Bring the counts back as sources.** Ask "Needs you: [bt-count]" for the visit and form counts from the service's own records; they arrive as the person's words or a file they give you. Keep each as a source with `from` saying where it came from, and count the evidence by lineage (riskiest-assumption-first).
6. **Close** with a file in the work folder holding the counts and their sources' IDs as `output`, and the verdict the pass mark gives, landing first (wink-land). Visitors who act on a page they can see are level 2; leaving an email is an action costing them little, level 3.

## Outcomes
None yet: shipped with the business pack, and not yet used in an idea.
