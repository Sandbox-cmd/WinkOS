---
id: 01M9FXRE34FT8MDAR2RZSCBY90
type: schema
format: 1
created: 2026-12-10T16:09:57.604+04:00
source: gate
---

# Kinds of action

Every act Wink does is one of these kinds. A grant names one as its verb, and a tool's manifest names one as its action. Each kind carries a default class: whether it can be put back (`restore`: restorable, compensable or neither), whether other people see it (`seen`), and whether anything leaves this computer (`egress`). A tool's manifest refines the default for its own calls, and a restriction always wins. Wink's makers ship this file; your own kinds of thing are in the `schema.md` at the top of your folder.

| kind | means | restore | seen | egress |
|---|---|---|---|---|
| publish | Put something where other people can see it, such as a post or a page | compensable | yes | yes |
| send | Deliver a message or a file to someone else | neither | yes | yes |
| spend | Pay or move money | compensable | yes | yes |
| deploy | Put a new version of something running live | compensable | yes | yes |
| delete | Remove something outside this computer | neither | yes | yes |
| print | Put something on paper | neither | no | yes |
| remove | Take away something Wink itself made earlier | neither | no | yes |
| undo | Put an earlier act back as it was | restorable | no | yes |
| record | Write one of Wink's own records in your folder | restorable | no | no |
| bench | Keep or restore a copy of a branch's work folder | restorable | no | no |
| backup | Copy your whole Wink folder to a place you chose, with a list of every file's fingerprint | restorable | no | no |
| write | Write a file on this computer | restorable | no | no |
| propose | Offer a change as a new branch of a repository on this computer, which you merge or not | restorable | no | no |
| run | Run a program or a command | neither | yes | yes |
| fetch | Read something from outside, such as a web page | restorable | no | yes |
| read | Read a file on this computer | restorable | no | no |
| set-price | Change what a product costs in your shop | compensable | yes | yes |
| update-product | Change the words a product shows in your shop | compensable | yes | yes |
