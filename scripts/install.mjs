import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync, unlinkSync, lstatSync, rmdirSync, openSync, closeSync, fchmodSync, fsyncSync, renameSync, linkSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname, resolve, relative } from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { configureModels, formatSummary } from './configure-models.mjs'

const root = resolve(import.meta.dirname, '..')
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
function read(path) {
  const bytes = readFileSync(path)
  try {
    return utf8.decode(bytes)
  } catch (cause) {
    throw Error('Invalid UTF-8: ' + path, { cause })
  }
}
const list = p => readdirSync(p, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
  .map(e => relative(p, join(e.parentPath, e.name)).replaceAll('\\', '/'))
const files = list(join(root, 'skills')).map(p => 'skills/' + p)
const names = files.filter(p => p.endsWith('/SKILL.md')).map(p => p.split('/')[1])
const block = '<!-- HAS begin -->\n' + read(join(root, 'global.md')).trim() + '\n<!-- HAS end -->\n'

function destination(path, directory = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return
  if (stat.isSymbolicLink() || (!directory && stat.nlink > 1)) throw Error('Linked destination ' + path)
  if (directory ? !stat.isDirectory() : !stat.isFile()) throw Error('Invalid destination ' + path)
  return stat
}

function replace(path, data, existing, mode = 0o666) {
  const temp = join(dirname(path), '.has-' + randomUUID() + '.tmp')
  const fd = openSync(temp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, data)
      fchmodSync(fd, existing ? existing.mode & 0o777 : mode & ~process.umask())
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    if (existing) renameSync(temp, path)
    else linkSync(temp, path)
  } finally {
    rmSync(temp, { force: true })
  }
}

export function manage(action, home) {
  if (!['preview', 'install', 'update', 'rollback', 'validate'].includes(action)) throw Error('Unknown action')
  destination(home, true)
  const state = join(home, 'has-backup.json')
  const journal = destination(state)
  const backup = journal ? JSON.parse(read(state)) : []
  const last = backup.at(-1)
  if (action === 'rollback' && !last) throw Error('No HAS backup')
  destination(join(home, 'skills'), true)
  const before = {}, after = {}, stats = {}
  const keys = new Set(['AGENTS.md', ...files, ...Object.keys(last?.after ?? {})])
  for (const key of keys) {
    if (!/^(AGENTS\.md|skills\/[a-z0-9-]+\/[a-zA-Z0-9_-]+\.(md|json|mjs))$/.test(key)) throw Error('Unsafe path')
    const path = join(home, key)
    if (key !== 'AGENTS.md') destination(dirname(path), true)
    const stat = stats[key] = destination(path)
    const current = before[key] = stat ? read(path) : null
    if (last && Object.hasOwn(last.after, key) && current !== last.after[key] &&
        !(action === 'rollback' && current === last.before[key])) throw Error('Local edit preserved: ' + key)
    if (action === 'rollback') {
      after[key] = Object.hasOwn(last.before, key) ? last.before[key] : current
    } else if (key === 'AGENTS.md') {
      if (!last && current?.includes('<!-- HAS')) throw Error('Unmanaged instructions')
      const base = last ? last.base : current
      after[key] = (base ? base + '\n\n' : '') + block
    } else {
      if (!Object.hasOwn(last?.after ?? {}, key) && current !== null) throw Error('Skill collision ' + key)
      after[key] = files.includes(key) ? read(join(root, key)) : null
    }
  }
  for (const name of names) {
    const dir = join(home, 'skills', name)
    if (!last?.after['skills/' + name + '/SKILL.md'] && existsSync(dir) && action !== 'rollback')
      throw Error('Existing skill directory ' + name)
    if (!read(join(root, 'skills', name, 'SKILL.md')).replaceAll('\r', '').startsWith('---\nname: ' + name + '\n'))
      throw Error('Invalid skill ' + name)
  }
  const changed = [...keys].filter(k => before[k] !== after[k])
  if (action === 'validate' && changed.length) throw Error('Drift: ' + changed.join(', '))
  if (action === 'preview' || action === 'validate' || (!changed.length && action !== 'rollback')) return changed
  const save = () => replace(state, JSON.stringify(backup), journal, 0o600)
  if (action !== 'rollback') {
    backup.push({ before, after, base: last ? last.base : before['AGENTS.md'] })
    save()
  }
  for (const key of changed) {
    const path = join(home, key)
    if (after[key] === null) {
      unlinkSync(path)
      if (key !== 'AGENTS.md' && !readdirSync(dirname(path)).length) rmdirSync(dirname(path))
    } else {
      mkdirSync(dirname(path), { recursive: true })
      replace(path, after[key], stats[key])
    }
  }
  if (action === 'rollback') { backup.pop(); save() }
  return changed
}

if (import.meta.main) {
  const rawArgs = process.argv.slice(2)
  const flags = new Set(rawArgs.filter(a => a.startsWith('--')))
  const action = rawArgs.find(a => !a.startsWith('--')) || 'preview'
  const autoModels = !flags.has('--no-auto-models')
  const forceModels = flags.has('--force-models')
  const home = process.env.CODEX_HOME || join(homedir(), '.codex')
  const orca = (...args) => execFileSync(process.env.ORCA_CLI_COMMAND || 'orca', [...args, '--environment', 'local'], { encoding: 'utf8', windowsHide: true })

  if (action !== 'rollback') {
    const runtime = JSON.parse(orca('status', '--json')).result.runtime
    const agents = JSON.parse(orca('agent', 'installed', '--json')).result.agents.map(a => a.id)
    console.log('Orca:', runtime.appVersion, runtime.state, '| Providers:', agents.join(', '), '| Home:', home)
    if (runtime.state !== 'ready' || !agents.includes('codex') || !orca('skills', 'get', 'orchestration', '--full').includes('worker-start'))
      throw Error('Native Codex orchestration unavailable')
    if (!existsSync(join(home, 'skills/obsidian-project-memory/scripts/memory.mjs'))) {
      console.warn('Warning: obsidian-project-memory is not installed in ' + home + '. HAS skills will still install, but Obsidian memory commands require installing obsidian-project-memory separately.')
    }
  }

  if (autoModels && ['setup', 'preview', 'install', 'update'].includes(action)) {
    const write = action !== 'preview'
    const result = configureModels({ write, force: forceModels })
    console.log('\nDetected model routing:')
    console.log(formatSummary(result.summary))
    if (result.changes.length) {
      console.log(write
        ? `Updated skills/hybrid-orchestrator/roles.json for ${result.changes.length} role(s).\n`
        : `${result.changes.length} role(s) will be auto-configured during install/setup.\n`)
    } else {
      console.log('All role routes match your installed Orca models.\n')
    }
  }

  if (action === 'setup') {
    const step = existsSync(join(home, 'has-backup.json')) ? 'update' : 'install'
    console.log(step, manage(step, home))
    manage('validate', home)
    const found = JSON.parse(orca('skills', 'installed', '--json')).result.skills
    for (const name of names)
      if (!found.some(s => s.name === name && s.providers.includes('codex'))) throw Error('Not discovered: ' + name)
    console.log(names.length, 'Codex skills discovered and validated.')
  } else {
    console.log(action, manage(action, home))
    if (action === 'validate') {
      const found = JSON.parse(orca('skills', 'installed', '--json')).result.skills
      for (const name of names)
        if (!found.some(s => s.name === name && s.providers.includes('codex'))) throw Error('Not discovered: ' + name)
      console.log(names.length, 'Codex skills discovered')
    }
  }
}
