# Source-backed Lua structural editing (V55 continuation)

This adds editable source regions to the existing imported Lua Logic workspace. It does not replace the original program with a guessed visual implementation.

## Use

1. Import a Lua program and open Logic / Original functions.
2. Select the program initialization or a function. Choose **Edit block** to edit its direct statements, or **Edit structure** on a supported expression/statement node.
3. Add, remove or reorder statement cards. Supported typed statements include local declaration, single assignment, return, function call, if (single branch), while, numeric for, repeat/until, do and break. Open nested body editors for control-flow nodes.
4. Open an expression editor to add/remove operation, variable, number, text, boolean, nil, call, table index or property nodes. Connect by dragging an output onto an input or selecting the input source. Choose a result and prune unused nodes. A socket has one input; an expression output can be consumed once to avoid accidental repeated evaluation.
5. Review generated Lua and apply. The original full program is parsed before the patch is accepted. The workspace's **Generated graph** mode reparses and displays the resulting Logic source; its function list includes the generated units. This view is read-only. Return to **Original anchors** and reopen an edited region for subsequent structural edits.
6. Existing project Undo/Redo and metadata export keep the source patches. Reset region restores that original source region, including prior token edits folded into it.

## Fidelity and limits

Original Lua is retained; changes are patches on validated source ranges. Existing edits wholly inside a region are folded into that region instead of discarded. Enclosing/conflicting edits are not silently overwritten. Unedited regions retain their original text. Complex unsupported statements and expressions remain exact executable Lua rather than fabricated native nodes. Changes to statement order or expressions can intentionally change behavior or lexical scope; syntax validation is not semantic equivalence. The full preview and hardware behavior must be tested separately.

The generated graph shows Logic patches, not Design patches or the final hybrid overlay. Design/source conflicts are checked by the existing Builder commit path. The current graph editor is a source-backed structural editor, not unrestricted native Lua-to-Builder compilation. Multi-branch if, generic for, complex multiple assignments, method calls and closures can remain preserved source; they are not all editable through native sockets yet. The single-result expression editor avoids implicitly changing multiple-return slots. Existing import/project size limits remain, and the structural editor caps an expression at 2000 nodes/200 nesting levels and a block at 10000 statements. Top-level empty source and empty original function bodies have no editable source range; new nested bodies can be populated.

## Verification

Run `npm run test:visual-builder` or `node --test tests/lua-source-structure.test.js`. Eleven structural test cases passed in an isolated JavaScript harness with the repository's vendored Lua parser, including an edit to a 2500-statement function. Both modified UI modules passed JavaScript syntax checks. The full Node suite, browser interaction and preview runtime acceptance case must still run in a checkout; the test for metadata round-trip and actual Lua execution is included in the V55 suite. Use the local ZIP audit tool and runtime previews with ABA Logique, ProbasMaster and SuperEspace; those documents are not committed.
