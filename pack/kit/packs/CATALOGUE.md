---
id: 01M9GY72MSE921PEQJZF34YGDW
type: catalogue
format: 1
created: 2026-12-11T01:37:11.805+04:00
source: gate
---

# The first-party methods

Every method the five first-party packs ship, with the fingerprint (sha256) of its file. A method
is used in place from its pack, or copied into another project by adopting it. All of it is
provisional until the owner approves the packs' words.

| pack | method | when to use | sha256 |
|---|---|---|---|
| software | propose-back | Use when a tested, reviewed change is ready to go back to the person's own repository as a branch they can merge. | 6239d5bcd039f4bf4f518bbcb5e1cbee643d30b94a4e243a47e06ef82a66272e |
| software | review-a-diff | Use before a change goes back to the person: a reader with no stake reads the change itself, never your account of it. | fe85937605ec945631815e0bb19c48fc53d3c2d9f6370caf2bd12b8f48608514 |
| software | test-first-change | Use when software must change and the change must be shown to work: a bug to fix or a behaviour to add. | 4154889c8937133d2723b1d586daf9340ae59eb4a4287d8f36bec21a60fbe6ee |
| analysis | held-out-slice | Use when a model, a rule or a pattern was found in data and might only fit the rows it was found in: test it once on rows it never saw. | 7d3f736a4cb4abf4a142d98bdd9f424f90dc5225456bd1db76c04dad116f1188 |
| analysis | question-data-model-check | Use when a question can be answered from a set of records, such as how much, how often, what changed, or whether one thing goes with another. | f59a29e9b9fa4399f4264b4f54f21da9cf676e1487e5f057e19d048e20534114 |
| analysis | sensitivity-sweep | Use when an answer rests on choices someone could have made differently, to find which ones the conclusion depends on. | 56c28b1b286b83a7fc383f94e3915024dbc3017c4b7e3aa97d17163750a448e0 |
| content | style-sheet-from-choices | Use when several choices about a look or a voice have been made and the next pieces should follow them without asking again. | e0eefaecf53efcb5a2cc66bd57482b853b638260aa8b3813ba47c6556a55336e |
| content | two-options-side-by-side | Use when taste decides: a look, a name, a layout or a line of copy, where no fact could settle the choice. | bcb854684527881d77f3f1a188e4f7ee297fd0c02edf619d1affb6bb9e16be8e |
| content | writing-to-a-word-limit | Use when a piece of writing has a hard length: a post, a caption, a page section, a bio, a subject line. | 4415e6dbdb5a8b85679262b12add756ef2e8a004d69b5e8afd625ad5cfa57889 |
| hardware | bring-up-checklist | Use when a board or device is powered for the first time, or after its wiring changed: one check at a time, smallest risk first, so a fault is found before it can do damage. | 0cece71859408083c99ad1219b00cd228904df51c156a3a537b29461a8cf7190 |
| hardware | deploy-as-an-act | Use when new software must go onto a device: prepare it as exactly as an outward act, with its way back, for the person to carry out. | 79156bb84227d8e95d77637ff92596231eb04c7b60d130ba571f930e0607869e |
| hardware | tolerance-test-before-printing | Use before printing an enclosure or any part that must fit another, so a full print is not wasted on a gap of half a millimetre. | 3ec99f9190973dce3bfdadcb7b361d8b441e7618b000d9482fe6ed5d530ffd1e |
| business | interview-script | Use when the next evidence must come from people talking about what they do now: a short script of questions about what they did, not what they think of the idea. | 8dbf6b2fc96daf1cc2e4cfb2349a40b8c0d51590f231c9dda3ae1510331cae29 |
| business | price-test-with-a-floor | Use when the question is what people will pay: show a price, see who acts, and never show a price below the lowest one the idea can live on. | ee69babc986c88891bd7545258be8cf4a58ee065a0a5b0e1352d8e65e920a663 |
| business | riskiest-assumption-first | Use when an idea for a product or a service needs several things to be true, to test first the one that would sink it, before anything is built. | 4dc080be2d66c8c74d779803420a59a5a8bcd9ab4cedcfe04246c3bf47a5a43d |
| business | smoke-test-page | Use when the question is whether people want something enough to act: a page that describes the offer and counts who takes the next step. | d13e5490746757b665d9d4de178c7c300aa4239360067ab4228dd662b6b2ab07 |
