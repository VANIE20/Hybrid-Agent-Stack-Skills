import { readFileSync, writeFileSync, openSync, closeSync, fsyncSync, renameSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

const root = resolve(import.meta.dirname, '..')
const defaultRolesPath = join(root, 'skills', 'hybrid-orchestrator', 'roles.json')

const ROLE_TIER = {
  main: 'high',
  reviewer: 'high',
  planner: 'high',
  ui: 'high',
  developer: 'balanced',
  qa: 'balanced',
  knowledge: 'fast'
}

const ROLE_EFFORTS = {
  main: ['high', 'xhigh', 'medium', 'max', 'low'],
  reviewer: ['high', 'xhigh', 'medium', 'max', 'low'],
  planner: ['high', 'xhigh', 'medium', 'max', 'low'],
  ui: ['high', 'xhigh', 'medium', 'max', 'low'],
  developer: ['high', 'medium', 'xhigh', 'low'],
  qa: ['medium', 'high', 'low', 'xhigh'],
  knowledge: ['low', 'medium', 'high']
}

const ROLE_PROVIDERS = {
  ui: ['antigravity', 'claude', 'codex', 'copilot'],
  default: ['codex', 'claude', 'antigravity', 'copilot']
}

function modelText(model) {
  return [model?.id, model?.label, model?.description].filter(Boolean).join(' ').toLowerCase()
}

function hasEfforts(model) {
  return Array.isArray(model?.efforts) && model.efforts.length > 0
}

function versionBonus(id = '') {
  const match = String(id).match(/(\d+(?:\.\d+)?)/)
  return match ? Math.min(Number.parseFloat(match[1]), 20) * 2 : 0
}

export function scoreModel(role, model) {
  const tier = ROLE_TIER[role] ?? 'balanced'
  const text = modelText(model)
  const id = String(model?.id ?? '').toLowerCase()
  let score = versionBonus(id)

  if (model?.isDefault) score += tier === 'fast' ? 8 : 25
  if (hasEfforts(model)) score += 15
  if (/\borchestrator\b/.test(id) && !hasEfforts(model)) score -= 35
  if (/\blegacy\b/.test(text)) score -= 40

  const isFast = /\b(mini|nano|haiku|flash|lite|luna|fast|carbon|small)\b/.test(text)
  const isFlagship = /\b(opus|astra|neon|pro|o3|o1|codex-max)\b/.test(text)
  const isBalanced = /\b(sonnet|sol|codex|hydrogen)\b/.test(text)

  if (tier === 'high') {
    if (isFlagship) score += 45
    if (isBalanced) score += 20
    if (isFast) score -= 25
  } else if (tier === 'balanced') {
    if (isBalanced) score += 40
    if (isFlagship) score += 25
    if (isFast) score -= 10
  } else {
    if (isFast) score += 45
    if (isBalanced) score += 15
    if (isFlagship) score -= 10
  }

  return score
}

export function pickModel(role, models) {
  const valid = (Array.isArray(models) ? models : []).filter(m => typeof m?.id === 'string' && m.id.trim())
  if (!valid.length) return null
  const ranked = [...valid].sort((a, b) => scoreModel(role, b) - scoreModel(role, a))
  return ranked[0]
}

export function pickEffort(role, model) {
  const efforts = Array.isArray(model?.efforts) ? model.efforts.map(e => e?.value).filter(Boolean) : []
  if (!efforts.length) return typeof model?.defaultEffort === 'string' ? model.defaultEffort : ''
  const preferred = ROLE_EFFORTS[role] ?? ['high', 'medium', 'low']
  for (const value of preferred) {
    if (efforts.includes(value)) return value
  }
  if (model?.defaultEffort && efforts.includes(model.defaultEffort)) return model.defaultEffort
  return efforts[0]
}

function modelMatches(roleEntry, installedIds, catalogs) {
  if (!installedIds.includes(roleEntry.agent)) return false
  const models = catalogs[roleEntry.agent]
  if (!Array.isArray(models)) return false
  const found = models.find(m => m?.id === roleEntry.model)
  if (!found) return false
  const efforts = Array.isArray(found.efforts) ? found.efforts.map(e => e?.value).filter(Boolean) : []
  if (!efforts.length) return !roleEntry.effort || roleEntry.effort === found.defaultEffort
  return efforts.includes(roleEntry.effort)
}

function chooseProvider(role, installedAgents, catalogs) {
  const defaultAgent = installedAgents.find(a => a?.default)?.id
  const installedIds = installedAgents.map(a => a?.id).filter(Boolean)
  const baseOrder = ROLE_PROVIDERS[role] ?? ROLE_PROVIDERS.default
  const priority = [...new Set([
    ...(role === 'ui' ? baseOrder : [baseOrder[0], defaultAgent, ...baseOrder.slice(1)]),
    defaultAgent,
    ...installedIds
  ])].filter(Boolean)

  for (const agent of priority) {
    if (!installedIds.includes(agent)) continue
    const models = catalogs[agent]
    if (Array.isArray(models) && models.some(m => typeof m?.id === 'string' && m.id.trim())) {
      return agent
    }
  }
  return null
}

export function resolveRoles(baseRoles, installedAgents, catalogs, { force = false } = {}) {
  const agents = Array.isArray(installedAgents) ? installedAgents : []
  const installedIds = agents.map(a => a?.id).filter(Boolean)
  const resolved = {}
  const changes = []
  const summary = []

  for (const [role, current] of Object.entries(baseRoles)) {
    if (!force && modelMatches(current, installedIds, catalogs)) {
      resolved[role] = { ...current }
      summary.push({ role, agent: current.agent, model: current.model, effort: current.effort, status: 'kept' })
      continue
    }

    const agent = chooseProvider(role, agents, catalogs)
    if (!agent) {
      throw Error(`No installed Orca provider with available models could satisfy role "${role}".`)
    }
    const model = pickModel(role, catalogs[agent])
    if (!model) {
      throw Error(`Provider "${agent}" returned no usable models for role "${role}".`)
    }
    const effort = pickEffort(role, model)
    const next = { ...current, agent, model: model.id, effort }
    const changed = next.agent !== current.agent || next.model !== current.model || next.effort !== current.effort
    resolved[role] = next
    if (changed) changes.push({ role, from: current, to: next })
    summary.push({
      role, agent: next.agent, model: next.model, effort: next.effort,
      status: changed ? 'auto-detected' : 'kept'
    })
  }

  return { roles: resolved, changes, summary }
}

function queryOrca(args) {
  const raw = execFileSync(
    process.env.ORCA_CLI_COMMAND || 'orca',
    [...args, '--environment', 'local', '--json'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
  )
  const parsed = JSON.parse(raw)
  if (!parsed?.ok) throw Error('Orca command failed: ' + args.join(' '))
  return parsed.result
}

function writeAtomic(filePath, content) {
  const temp = join(dirname(filePath), '.has-' + randomUUID() + '.tmp')
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, content, 'utf8')
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(temp, filePath)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function discoverCatalogs(request = queryOrca) {
  const installed = request(['agent', 'installed'])?.agents ?? []
  const catalogs = {}
  for (const agent of installed) {
    if (!agent?.id) continue
    try {
      const result = request(['agent', 'models', '--agent', agent.id])
      catalogs[agent.id] = Array.isArray(result?.models) ? result.models : []
    } catch {
      catalogs[agent.id] = []
    }
  }
  return { installed, catalogs }
}

export function formatSummary(summary) {
  const rows = [
    ['Role', 'Provider', 'Model', 'Effort', 'Status'],
    ...summary.map(s => [s.role, s.agent, s.model, s.effort || '(default)', s.status])
  ]
  const widths = rows[0].map((_, i) => Math.max(...rows.map(r => r[i].length)))
  return rows.map((r, idx) => {
    const line = r.map((cell, i) => cell.padEnd(widths[i])).join('  ')
    return idx === 0 ? line + '\n' + widths.map(w => '-'.repeat(w)).join('  ') : line
  }).join('\n')
}

export function configureModels({
  write = false,
  force = false,
  rolesPath = defaultRolesPath,
  request = queryOrca
} = {}) {
  const baseRoles = JSON.parse(readFileSync(rolesPath, 'utf8'))
  const { installed, catalogs } = discoverCatalogs(request)
  const result = resolveRoles(baseRoles, installed, catalogs, { force })
  if (write && result.changes.length) {
    writeAtomic(rolesPath, JSON.stringify(result.roles, null, 2) + '\n')
  }
  return result
}

if (import.meta.main) {
  const args = new Set(process.argv.slice(2))
  const write = args.has('--write')
  const force = args.has('--force')
  const result = configureModels({ write, force })
  console.log(formatSummary(result.summary))
  if (result.changes.length) {
    console.log(write
      ? `\nUpdated skills/hybrid-orchestrator/roles.json (${result.changes.length} role(s) configured).`
      : `\nPreview only: ${result.changes.length} role(s) would be updated. Re-run with --write to save.`)
  } else {
    console.log('\nAll configured roles match available Orca models.')
  }
}
