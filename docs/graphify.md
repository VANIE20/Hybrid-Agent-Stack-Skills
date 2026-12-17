# Local Graphify for HAS

Use a graph when it helps trace symbols and dependencies across reviewed files. Use direct search for small tasks. Confirm all edges against source before editing. The project's scoped Obsidian notes remain authoritative.

## Installation and boundaries

The upstream [Graphify repository](https://github.com/Graphify-Labs/graphify) documents integrations including Codex, Claude Code, Gemini CLI and Cursor. The tested [graphifyy 0.9.130 wheel](https://pypi.org/project/graphifyy/0.9.130/) declares Apache-2.0 with LICENSE-MIT and NOTICE files and requires Python 3.11.5 through 3.14. Windows validation used Python 3.14, uv, tree-sitter grammars, NetworkX, NumPy, PyYAML and RapidFuzz. No upstream code is bundled.

Review the pinned distribution and its dependencies before installing. For this run the wheel SHA-256 matched PyPI at `2c591e202f0b90f5f48cd29243ecbd064673795af09d38e911c3747d38b24846`. Use a separate uv tool environment. Do not replace another installation without reviewing it.

```powershell
uv tool install --no-build --python 3.14 graphifyy==0.9.130
graphify --version
```

The G-Stack adapter expects an existing Graphify executable and runs whole-directory updates. HAS shares that one distribution but passes only explicit Git blobs to its Python AST extractor. No agent plugin installer, watcher, server, remote semantic analysis or vault export is needed. Upstream visualization and wiki exports are separate optional workflows. Do not point them at the production vault. Use the returned source, relationship and target triples for a dependency diagram when useful.

## Use from an authorized checkout root

```powershell
$homeDir = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$graph = Join-Path $homeDir 'skills/hybrid-orchestrator/graphify.mjs'
node $graph index src/invoice.py src/tax.py
node $graph status
node $graph query vat
```

Supply the entire intended selection on refresh. Only clean, tracked regular Python, JavaScript and TypeScript family files are eligible. Review each file for sensitive content first. Heuristics cannot identify every secret. There is a limit of 500 files, 512 KiB per file and 16 MiB total. Avoid private notes, generated assets and unrelated code. Selected committed files are staged temporarily outside the checkout. Extraction uses an isolated interpreter, minimal environment and a socket guard. This requires a trusted local Python runtime and is not an OS sandbox.

The compact index lives in the worktree's private Git directory as `has-graph.json`. It carries the checkout identity, HEAD, selected paths and extractor version. Queries see only that selection. Hidden Git entries and changed selected files block use. A revision or selection change requires indexing again. There is no automatic background rebuild. For rollback stop using the feature, inspect the specific derived index before removing it, and use the HAS installer rollback only if the last update is the one to revert. Remove the isolated tool with `uv tool uninstall graphifyy` only after checking other consumers and obtaining authorization.

## Measured fixture

With `HAS_GRAPH_TEST=1`, run `node --test tests/graphify.test.mjs` to exercise the installed parser. A separate disposable four-file Python checkout contained a VAT definition, its caller, a transitive importer and a comment-only mention. The question was which files define or directly use VAT.

| One Windows run | Time | Result |
| --- | ---: | --- |
| Git grep for vat | 69 ms | Both relevant files plus the comment-only file |
| First index | 3,831 ms | 8 nodes, 10 edges, 858 bytes |
| Unchanged index check | 434 ms | Reused the existing index |
| Query vat | 376 ms | Both relevant files and the correct import and call edges |

Both methods recovered both files. Graphify excluded the comment and cost more time. No model token or large-project savings were measured. Keep this opt-in for high-value structural questions.
