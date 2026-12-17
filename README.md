# Hybrid Agent Stack (HAS)

A clean, portable engineering orchestration skill pack for **Orca** and **Codex**.

HAS coordinates multi-agent engineering work inside an Orca session. A **Main Orchestrator** handles planning, scoped delegation, independent QA/security review, Git checkpoints, and optional Obsidian project memory — without adding any background server, file watcher, or automatic Git hooks.

---

## Quick Start (Automatic Model Detection)

### Option A: Copy-Paste Prompt for Your AI Agent (Orca / Codex)

**Use in your current workspace:**
```text
Please install and use this skill pack in my workspace: https://github.com/VANIE20/Hybrid-Agent-Stack-Skills.git
```

**Install globally (works across all your workspaces/projects):**
```text
Please install this skill pack globally into my ~/.codex home so it works across all my workspaces: https://github.com/VANIE20/Hybrid-Agent-Stack-Skills.git — clone it, run `node scripts/install.mjs setup` to auto-detect my available Orca models, and verify discovery with `node scripts/install.mjs validate`.
```

### Option B: Install Manually via Terminal

Clone this repository and run the one-command setup. The installer automatically queries your local Orca runtime, detects which AI providers and models your account has available, configures `skills/hybrid-orchestrator/roles.json` for your machine, and installs all 11 skills + global instructions into `~/.codex`.

```powershell
git clone https://github.com/VANIE20/Hybrid-Agent-Stack-Skills.git
cd Hybrid-Agent-Stack-Skills
node --test
node scripts/install.mjs setup
```

> **Preview before installing:** Run `node scripts/install.mjs preview` to see which models HAS detects for each role and which files will be created before writing anything.

---

## Prerequisites (Required vs. Optional)

### Required
| Tool | Why it is needed | How to check |
|---|---|---|
| **Git** | Clone this repo and manage project checkpoints | `git --version` |
| **Node.js 24+** | Runs the installer, auto-model detector, tests, and health checks | `node --version` |
| **Orca (running locally)** | Provides native multi-agent orchestration and the built-in `orchestration` skill | `orca status --environment local --json` |
| **Codex (signed in via Orca)** | Primary host where HAS installs global instructions (`~/.codex/AGENTS.md`) and discovers all 11 skills | `orca agent installed --environment local --json` |

### Optional *(not required — safe to skip)*
| Tool | Status | When you would want it |
|---|---|---|
| **Additional Orca providers** *(Antigravity, Claude, GitHub Copilot, etc.)* | **Optional** | Only if you want different models for specific roles (for example, Antigravity for UI). If you only have Codex, HAS automatically routes every role to your Codex models. |
| **Obsidian + `obsidian-project-memory` skill** | **Optional** | Only if you want persistent session handoffs and checkpoint notes saved in an Obsidian vault. Install `obsidian-project-memory` separately in `~/.codex/skills/obsidian-project-memory/` and connect your own vault. All 11 HAS skills install and work without it. |
| **Local Graphify (`graphifyy`)** | **Optional** | Only if you want opt-in AST symbol/dependency graph queries on large Python/JS/TS codebases. Requires Python 3.11.5–3.14 and `uv`. See [docs/graphify.md](docs/graphify.md). |

---

## Step-by-Step Installation Guide

Follow these steps on a fresh machine:

### Step 1: Install Required Tools
1. Install **Git** (https://git-scm.com/) and **Node.js 24+** (https://nodejs.org/).
2. Install **Orca**, open it so the local Orca runtime is running, and sign in to **Codex** inside Orca.
3. *(Optional)* Sign in to any extra providers you want to use (such as Antigravity, Claude, or GitHub Copilot).

### Step 2: Verify Orca Is Ready
Open a terminal (PowerShell or shell) and confirm your local tools respond:

```powershell
git --version
node --version
orca agent installed --environment local --json
```

Make sure `codex` appears in the installed agents list.

### Step 3: Clone This Repository

```powershell
git clone https://github.com/VANIE20/Hybrid-Agent-Stack-Skills.git
cd Hybrid-Agent-Stack-Skills
```

### Step 4: Preview Detected Models *(Optional, Recommended)*
Check which models HAS will auto-select for your account and which files will be installed — without modifying anything yet:

```powershell
node scripts/install.mjs preview
```

### Step 5: Run One-Command Setup
Run the installer to auto-configure `skills/hybrid-orchestrator/roles.json` for your Orca models, install all 11 skills + the global `AGENTS.md` block into `~/.codex`, and validate Codex skill discovery:

```powershell
node scripts/install.mjs setup
```

*(Optional sanity check before or after setup: run `node --test` to verify all unit tests pass.)*

### Step 6: Verify Everything Works
Run the read-only health check:

```powershell
node scripts/doctor.mjs
```

- **PASS** on Node, Git, Orca runtime, skill discovery, HAS installation, and all 7 `Route <role>` checks means you are ready to go.
- **WARNING / NOT APPLICABLE** on optional items (`Project memory helper`, `Memory binding`, `Graphify`) is completely normal if you skipped those optional add-ons.
- Open a **fresh Orca / Codex chat** in any of your Git projects to start using HAS!

### Step 7: Optional Add-Ons *(Skip If Not Needed)*
- **To add Obsidian memory later:** Install the `obsidian-project-memory` skill into `~/.codex/skills/obsidian-project-memory/`, register your Obsidian vault, then open your target project in Orca and ask:
  > *"Initialize this project using Hybrid Agent Stack. Use `Projects/<your-project-name>` in AI-Agent and create it if missing."*
- **To add Graphify later:** Follow [docs/graphify.md](docs/graphify.md) (`uv tool install --no-build --python 3.14 graphifyy==0.9.130`).

---

## Automatic Model Routing

Every user and workplace has different providers and models enabled in Orca (Codex, Antigravity, Claude, GitHub Copilot, etc.).

During `node scripts/install.mjs setup` (or `install` / `update`), HAS runs [scripts/configure-models.mjs](scripts/configure-models.mjs) to:

1. Query `orca agent installed --environment local --json`
2. Inspect each installed provider's live catalog via `orca agent models --agent <provider> --environment local --json`
3. Keep any role route that already matches your live catalog, and automatically pick the best available provider, model, and reasoning effort for any missing route:
   - **High-reasoning roles** (`main`, `planner`, `reviewer`, `ui`): flagship / default high-effort models
   - **Balanced roles** (`developer`, `qa`): coding / balanced models (`high` for developer, `medium` for QA)
   - **Lightweight role** (`knowledge`): fast / low-effort model when available

### Re-detect or customize models anytime

```powershell
# Preview detected models for your current Orca account
node scripts/configure-models.mjs

# Update only missing/unavailable routes in roles.json
node scripts/configure-models.mjs --write

# Re-detect every role from scratch for your current Orca catalog
node scripts/configure-models.mjs --write --force

# Sync updated roles.json into ~/.codex and validate discovery
node scripts/install.mjs update
node scripts/install.mjs validate
```

You can also edit `skills/hybrid-orchestrator/roles.json` directly and run `node scripts/install.mjs update`. To skip automatic model detection during install, pass `--no-auto-models`.

---

## Using HAS on Your Projects

1. Open any Git repository in **Orca** with **Codex**.
2. To initialize a project with Obsidian memory, ask:
   > *"Initialize this project using Hybrid Agent Stack. Use `Projects/<your-project-name>` in AI-Agent and create it if missing."*
3. For day-to-day work, just start a fresh chat and describe your engineering task (or say *"continue"* to recover the latest verified checkpoint).

Only a small project `AGENTS.md` (and any project-specific rules you add) belongs inside your application repository. Keep credentials, personal vault notes, and `~/.codex/has-backup.json` out of Git.

---

## Health Checks, Updates & Rollback

### Check operational health

```powershell
node scripts/doctor.mjs
node scripts/doctor.mjs --json
```

`doctor.mjs` checks Node, Git, Orca runtime, skill discovery, installed role routes against your live provider catalogs, optional Obsidian memory binding (if declared in `AGENTS.md`), Codex notification/hooks status, and optional Graphify availability — read-only and without printing secrets or raw configs.

### Update or roll back installation

```powershell
# Update installed skills after pulling changes
node scripts/install.mjs update
node scripts/install.mjs validate

# Undo the last HAS install or update (restores your original ~/.codex/AGENTS.md)
node scripts/install.mjs rollback
```

The installer stores a local recovery backup in `~/.codex/has-backup.json` and refuses to overwrite conflicting manual edits, symlinks, or invalid UTF-8 files.

---

## Included Skills (11)

| Skill | Purpose |
|---|---|
| `hybrid-orchestrator` | Main coordinator workflow, task schema, gates, and native Orca dispatch (`dispatch.mjs`, `roles.json`, `graphify.mjs`) |
| `model-routing` | Provider, model, and reasoning-effort verification rules |
| `session-recovery` | Scoped context and Git/handoff recovery at session start |
| `project-initialization` | Clean project onboarding and workspace setup |
| `agent-planning` | Scoped implementation planning and acceptance criteria |
| `agent-development` | Disciplined, incremental TDD implementation |
| `agent-ui-ux` | UI/UX design review and visual verification |
| `agent-qa` | Independent read-only QA and verification gates |
| `agent-security` | Independent security, diff, and risk review |
| `git-checkpoint` | Clean, isolated local Git checkpoint workflow |
| `obsidian-memory` | Single-writer scoped Obsidian memory guard (`writer.mjs`) |

See [docs/upstream.md](docs/upstream.md) for methodology references and license boundaries.

---

## License

MIT License — Copyright (c) 2026 VANIE20. See [LICENSE](LICENSE).
