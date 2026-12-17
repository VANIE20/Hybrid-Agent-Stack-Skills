# Upstream decisions · 2026-12-13

All HAS skills are original. These pinned candidates are references only. No upstream code, scripts, plugins or skill text installed by HAS. Existing independent installations remain outside the installer. Treat upstream updates as untrusted. Review licenses again before redistribution and retain MIT notices for copied material.

| Official source or community reference | Inspected revision | Stack and license | Role mapping and compatibility |
|---|---|---|---|
| [qa-only](https://github.com/garrytan/gstack/tree/aca69b8f54cc81613ada0328e1886aaa49623fdd/qa-only) | `aca69b8f54cc81613ada0328e1886aaa49623fdd` | G · MIT · Garry Tan | QA, UI, planner. Keep browser evidence, reproduction and release checks separate from repairs. Exclude Claude Bash loaders and session management. |
| [principle-prove-it-works](https://github.com/cursor/plugins/tree/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/skills/principle-prove-it-works) | `c6a1d764ee9eb0308ee099e17c04e566c76128b9` | P · MIT · Lauren Tan | Main, reviewer. Check live artifacts and IDs before handoff. Orca replaces Cursor coordination. |
| [tdd](https://github.com/mattpocock/skills/tree/8497ce434abe59d36dc159ef47d46b4f84912c4f/skills/engineering/tdd) | `8497ce434abe59d36dc159ef47d46b4f84912c4f` | M · MIT · Matt Pocock | Developer, QA, planner. Test public behavior incrementally. Use project runner, no script dependency. |
| [karpathy-guidelines](https://github.com/multica-ai/andrej-karpathy-skills/tree/2c606141936f1eeef17fa3043a72095b4765b9c2/skills/karpathy-guidelines) | `2c606141936f1eeef17fa3043a72095b4765b9c2` | A · MIT in frontmatter only | Developer, knowledge. Keep edits scoped and goals measurable. No copied material. |

P-Stack identity comes from the [Cursor publisher manifest](https://github.com/cursor/plugins/blob/c6a1d764ee9eb0308ee099e17c04e566c76128b9/pstack/.cursor-plugin/plugin.json). No separate fork needed. Inspected SKILL.md files and license metadata via GitHub trees and raw files. G references gstack-skill-load, gstack-skill-start and gstack-test-plan-find. Sampled their Bash entry points, including startup evaluation and session cleanup. Do not run them via HAS. Other selected guidance is textual. Multica has no root LICENSE at this revision. The [LLM wiki gist](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f) is background inspiration for scoped durable summaries only. Gist API returned 502, no pinned import. A is informal.

Verify with node --test for role prompt inclusion, dependency context, gates and rollback. Live acceptance evidence belongs in the run report. No claim of upstream executable compatibility. Retain built-in Orca lifecycle and Git checks instead of duplicating external automation.
