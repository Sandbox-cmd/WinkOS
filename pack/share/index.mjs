// pack/share/: domain packs and methods (stage 7's contract, stages/7-packs-and-sharing/
// CONTRACT.md, "S7 §n", whose last two groups of rulings win over the sections above them). Made as
// named stubs by S7.1; each later piece fills the modules its row names (S7 §11), and changes no
// name or argument given here or at the top of each module.
//
// The part's written rule (S7 §9), held by checks/stage7/budget.test.mjs:
//   It runs in the gate's process; never decides allow, knock or deny and never touches policy.
//   It reads packs and methods; writes files only under methods/; appends to the log only through
//   ctx.log and keeps bytes only through ctx.keep. It never reads the policy folder or the state
//   directory: the gate hands it the effective settings and the pins. It imports only node:
//   modules, its own files, pack/gate/lib/ and pack/bench/'s copy identity.
// Since the rulings of 11 December 2026 a pack's fingerprint leaves no file out, so the pack's
// identity is computed here over every entry rather than by the bench's copy identity, which skips
// what a bench may hold; for every pack that can load, the two are the same number.
//
// The modules, and the piece that fills each:
//   manifest.mjs   S7.1, S7.3  reading a pack, its identity, pointers (the gate decides loading)
//   exchange.mjs   S7.3, S7.6  the fixed form of a method (S7.3); export, adopt, import (S7.6)
//   methods.mjs    S7.5        learned methods: the record, widening, the dial, stale
//   hands.mjs      S7.7        the By hand lists and the IDs a state page cites
// Their exported names and arguments are written at the top of each module. The gate calls them
// from pack/gate/lib/packs.mjs (loading, pointers, the pin screen) and pack/gate/lib/tools.mjs
// (wink_record's ops for methods).

export { packIdentity, readPack, readPacks, pointersOf, changes } from './manifest.mjs';
export { formFaults, exportMethod, adopt, importFile } from './exchange.mjs';
export { newMethod, widen, learnedPointers } from './methods.mjs';
// added by S7.5 and S7.6, beside the fixed names: the check-up's list of methods changed outside
// Wink, and the board's own acts: the learned methods it lists, widening and adoption
export { methodsChanged, methodsNow, widenOnBoard } from './methods.mjs';
export { adoptFile } from './exchange.mjs';
export { handSteps, citations, stepsIn } from './hands.mjs';
