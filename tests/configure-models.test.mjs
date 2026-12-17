import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveRoles, configureModels, pickEffort, pickModel } from '../scripts/configure-models.mjs'

const baseRoles = {
  main: { skill: 'hybrid-orchestrator', stack: 'PG', agent: 'codex', model: 'gpt-6.3-astra', effort: 'high', fallbacks: [] },
  planner: { skill: 'agent-planning', stack: 'GM', agent: 'codex', model: 'gpt-6.2-sol', effort: 'high', fallbacks: [] },
  ui: { skill: 'agent-ui-ux', stack: 'G', agent: 'antigravity', model: 'gemini-4-neon', effort: 'high', fallbacks: [] },
  developer: { skill: 'agent-development', stack: 'MA', agent: 'codex', model: 'gpt-6.2-sol', effort: 'high', fallbacks: [] },
  qa: { skill: 'agent-qa', stack: 'GM', agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium', fallbacks: [] },
  reviewer: { skill: 'agent-security', stack: 'MPA', agent: 'codex', model: 'gpt-6.2-astra', effort: 'high', fallbacks: [] },
  knowledge: { skill: 'obsidian-memory', stack: 'A', agent: 'codex', model: 'gpt-6.2-sol', effort: 'low', fallbacks: [] }
}

const fullEfforts = [{ value: 'low' }, { value: 'medium' }, { value: 'high' }]

test('keeps existing role routes when the user catalog already offers them', () => {
  const agents = [{ id: 'codex', default: true }, { id: 'antigravity', default: false }]
  const catalogs = {
    codex: [
      { id: 'gpt-6.3-astra', efforts: fullEfforts },
      { id: 'gpt-6.2-astra', efforts: fullEfforts },
      { id: 'gpt-6.2-sol', efforts: fullEfforts }
    ],
    antigravity: [
      { id: 'gemini-4-neon', efforts: fullEfforts }
    ]
  }
  const result = resolveRoles(baseRoles, agents, catalogs)
  assert.equal(result.changes.length, 0)
  assert.deepEqual(result.roles, baseRoles)
  assert.ok(result.summary.every(s => s.status === 'kept'))
})

test('auto-detects Codex-only environment with completely different models', () => {
  const agents = [{ id: 'codex', default: true }]
  const catalogs = {
    codex: [
      { id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex', isDefault: true, efforts: fullEfforts },
      { id: 'gpt-5.3-mini', label: 'GPT-5.3 Mini', description: 'Fast model', isDefault: false, efforts: fullEfforts },
      { id: 'gpt-5.0-legacy', label: 'Legacy', description: 'Legacy model', isDefault: false, efforts: fullEfforts }
    ]
  }
  const result = resolveRoles(baseRoles, agents, catalogs)
  assert.equal(result.changes.length, 7)
  assert.equal(result.roles.main.agent, 'codex')
  assert.equal(result.roles.main.model, 'gpt-5.3-codex')
  assert.equal(result.roles.main.effort, 'high')
  assert.equal(result.roles.ui.agent, 'codex')
  assert.equal(result.roles.ui.model, 'gpt-5.3-codex')
  assert.equal(result.roles.qa.effort, 'medium')
  assert.equal(result.roles.knowledge.model, 'gpt-5.3-mini')
  assert.equal(result.roles.knowledge.effort, 'low')
})

test('auto-detects mixed Claude and Antigravity environment with empty-effort models', () => {
  const agents = [{ id: 'claude', default: true }, { id: 'antigravity', default: false }]
  const catalogs = {
    claude: [
      { id: 'claude-opus-4-6', label: 'Claude Opus 4.6', isDefault: false, efforts: fullEfforts },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', isDefault: true, efforts: fullEfforts },
      { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', isDefault: false, efforts: [] }
    ],
    antigravity: [
      { id: 'gemini-pro-orchestrator', label: 'Orchestrator', efforts: [] },
      { id: 'gemini-3-pro', label: 'Gemini 3 Pro', isDefault: true, efforts: [{ value: 'medium' }, { value: 'high' }] }
    ]
  }
  const result = resolveRoles(baseRoles, agents, catalogs)
  assert.equal(result.roles.main.agent, 'claude')
  assert.equal(result.roles.main.model, 'claude-opus-4-6')
  assert.equal(result.roles.developer.model, 'claude-sonnet-4-6')
  assert.equal(result.roles.ui.agent, 'antigravity')
  assert.equal(result.roles.ui.model, 'gemini-3-pro')
  assert.equal(result.roles.ui.effort, 'high')
  assert.equal(result.roles.knowledge.model, 'claude-haiku-4-5')
  assert.equal(result.roles.knowledge.effort, '')
})

test('configureModels writes atomically only when --write is enabled', t => {
  const dir = mkdtempSync(join(tmpdir(), 'has-models-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const rolesPath = join(dir, 'roles.json')
  writeFileSync(rolesPath, JSON.stringify(baseRoles, null, 2) + '\n')

  const mockOrca = args => {
    if (args[0] === 'agent' && args[1] === 'installed') return { agents: [{ id: 'codex', default: true }] }
    if (args[0] === 'agent' && args[1] === 'models') {
      return { models: [{ id: 'gpt-6-luna', label: 'GPT-6-Luna', isDefault: true, efforts: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }] }] }
    }
    throw Error('Unexpected command')
  }

  const preview = configureModels({ write: false, rolesPath, request: mockOrca })
  assert.equal(preview.changes.length, 7)
  assert.equal(JSON.parse(readFileSync(rolesPath, 'utf8')).main.model, 'gpt-6.3-astra')

  const written = configureModels({ write: true, rolesPath, request: mockOrca })
  assert.equal(written.changes.length, 7)
  const saved = JSON.parse(readFileSync(rolesPath, 'utf8'))
  assert.equal(saved.main.model, 'gpt-6-luna')
  assert.equal(saved.main.effort, 'high')
  assert.equal(saved.qa.effort, 'medium')
  assert.equal(saved.knowledge.effort, 'low')
})

test('pickModel and pickEffort handle edge cases cleanly', () => {
  assert.equal(pickModel('main', []), null)
  assert.equal(pickEffort('main', { id: 'x', efforts: [] }), '')
  assert.equal(pickEffort('qa', { id: 'x', efforts: [{ value: 'xhigh' }] }), 'xhigh')
})
