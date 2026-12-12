---
id: 01M9GY72MQB444FKYACC2TE5B0
type: method
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
name: price-test-with-a-floor
---

## When to use
Use when the question is what people will pay: show a price, see who acts, and never show a price below the lowest one the idea can live on.

## Steps
1. **Work out the floor first,** before any price is chosen: the lowest price at which the idea covers its costs, computed by a script in the branch's work folder from figures the person gave (each cited by the line where they said it) or sources kept by `wink_record`. A figure nobody gave is written as a guess, and the floor resting on it is marked guessed.
2. **Seal the floor and the bar.** Open a test attempt whose `assumption` states the floor and the price to show, and whose `pass_mark` holds a number and what it is counted out of, such as "at least 3 of 60 visitors who see a price of 40 a month choose to sign up". A price under the floor is never shown, whatever the test would gain.
3. **Show the price on the page.** Put it on the smoke-test page (smoke-test-page), one price per attempt; a second price is a new attempt with its own sealed bar.
4. **Take no money in a test.** The sign-up step says the offer is not yet available and takes an email at most. Taking real money from people is a commitment to them: stop at that gate, show each risk's level, and let the person decide.
5. **Ask for the hands** as smoke-test-page says: "Needs you: [bt-account]", "Needs you: [bt-pay]" and "Needs you: [bt-show]".
6. **Close** with the counts, kept as sources, as `output`, landing first (wink-land). Choosing to sign up at a shown price is an action costing little, level 3; a payment is level 4.

## Outcomes
None yet: shipped with the business pack, and not yet used in an idea.
