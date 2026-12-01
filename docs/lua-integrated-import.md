# Integrated import: V55 continuation

## What changed

Create visual project now offers automatic, bounded keyboard exploration (up to 16 replay attempts, 8 observed screens, depth 5 and a 45-second exploration budget, excluding any blocking preview initialization). It prioritizes common menu routes and uses static callback/drawing/condition evidence to guide probes. Fresh previews use a separate math session and copied symbols/resources, and record only observed transitions. Menu highlight rectangles and D2Editor value-only changes are not treated as new pages. The same keyboard dispatch prefix as the interactive preview now reaches on.arrowKey handlers used by ProbasMaster. Manual capture remains available. If an initial preview was already opened, converting that running screen does not automatically replay fresh routes.

Design inspector exposes original Lua expression links for runtime-attributed graphics, style calls and D2Editor move/resize/text/visibility/read-only/font size operations. Open the universal syntax editor directly at the linked expression or enclosing call, edit its nodes and apply; the same source patches are used by generated Lua and Preview. Shared calls may affect multiple widget instances. Original source snapshots remain preserved and are flagged stale after structural changes; this is not a live bidirectional layout compiler.

Add linked page creates a new native page, a navigation button on the current page and a back button on the new page, using normal Builder event graphs. Added widgets/pages remain native; captured widgets are not indiscriminately unlocked. Preview this observed route replays the recorded keyboard route against regenerated Lua; the user must verify that the destination still matches after edits.

## Validation

Six targeted regression tests passed in an isolated JavaScript harness with the repository's actual parser and source modules. All six modified web modules passed syntax checks. The new tests are part of both standard test suites. The full browser/Node/Lua runtime suite and actual ABA Logique, ProbasMaster and SuperEspace imports were not executed in this environment because cloning the repository failed (DNS). The uploaded Lua sources were inspected for callback patterns; no third-party source was uploaded to GitHub.

Known limits: bounded exploration cannot guarantee all possible runtime states; dynamic widget factories, arbitrary input values, timers and CAS-dependent behavior can create more states. Captured appearance and Design properties do not automatically rebuild after logic edits; the regenerated preview is the execution reference. Observed original transitions are not freely rewritable native navigation links. Existing 50-page, 200-component/page and 4 MB project metadata limits remain. These changes are a development branch, not a published web/portable release.
