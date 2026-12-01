# Universal Lua 5.1 syntax editor — V55

## What is covered

The complete executable Lua 5.1 AST vocabulary (34 kinds emitted by this repository's luaparse parser) has typed syntax nodes and grammar sockets. This includes anonymous/named/local functions, closures and parameters, method receivers, dynamic calls, all table field forms, multi-assignment, varargs, return lists, if/elseif/else, numeric/generic for, repeat, while, do and break. Comments and exact lexical spacing are retained in the source-backed ranges. No unknown executable AST node is silently replaced by a generic opaque Lua block.

This is a grammar-complete **source-backed syntax graph**, not a free-form native dataflow compiler or proof of behavioral equivalence. The original Lua runtime continues to implement scope, evaluation order, closures, metamethods, multiple returns and TI-Nspire APIs.

## Editing

1. Import Lua, open Logic, then choose **Universal Lua editor**.
2. Search by node kind, identifier or line. Select a node to see its ordered/optional/required sockets, fields and child nodes.
3. Add/replace/remove nodes and reorder list sockets. Connect a copy by dragging from the node list or using Copy node / Connect copy. Copies may evaluate expressions again; there is no shared-expression alias or cycle.
4. Use explicit parentheses for single-result grouping. Lua grammar verification rejects invalid combinations (for example, a vararg in a non-vararg function, or an elseif after else).
5. Inspect generated Lua and apply. The compiler reparses the full program and compares it to the edited syntax graph. The existing project commit path validates source/Design conflicts and provides Undo/Redo and metadata persistence.
6. Reopen the universal editor to edit the regenerated program again, including newly created functions and nodes. Legacy original anchors become read-only after universal edits to avoid editing obsolete ranges.

The original source remains immutable. A piece map translates edits on the current generated source back into original-offset patches. Unedited round-trips are byte-exact; changed parents may be reformatted and their own comments relocated. Literal/token changes preserve unaffected ranges. Structural changes overlapping existing Design bindings are not automatically reconciled; the existing validation path rejects conflicting patches. Scope/variable names can intentionally change with user edits, and grammar validity is not runtime equivalence.

The opt-in preserveParens addition to vendored luaparse records explicit grouping, including grouped final call/vararg results, without altering the default AST. List and node rendering is paginated; there is no fixed per-program node count in this editor. Available memory, parser stack depth and the existing 4 MB project metadata limit still apply.

## Verification

- Twelve new regression cases were executed in an isolated JS harness with the actual vendored parser; all passed. The test corpus covers all 34 Lua 5.1 syntax kinds. A 6002-line program with 30006 syntax nodes was imported, edited and exported with only one changed literal.
- Run `npm run test:visual-builder` to execute the full suite, including `tests/lua-universal.test.js` and the real Lua-preview metadata/runtime acceptance case. The full Node/browser/runtime suite has not been executed in the editing environment.
- Run `python tools/audit-lua-document-graphs.py "ABA Logique Nspire 2 (1).zip" ProbasMaster.zip SuperEspace.zip` with the original ZIPs to verify coverage, exact unedited round-trip and a structural edit on each extracted script. This audit does not execute third-party Lua and does not publish their contents.
- Verify browser interactions, runtime screen navigation, TNS/TI-BASIC document preservation and offline portable behavior separately before release.

The three original documents remain acceptance fixtures, not completed validations.
