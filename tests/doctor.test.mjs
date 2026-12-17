import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { roles } from '../skills/hybrid-orchestrator/dispatch.mjs'
import { manage } from '../scripts/install.mjs'
import { runDoctor, formatReport } from '../scripts/doctor.mjs'

const secret = 'FIXTURE_SENSITIVE_TEXT'
const head = '0123456789abcdef0123456789abcdef01234567'
const folder = 'Projects/Demo-App'
const skillNames = [
  'agent-development', 'agent-planning', 'agent-qa', 'agent-security', 'agent-ui-ux',
  'git-checkpoint', 'hybrid-orchestrator', 'model-routing', 'obsidian-memory',
  'project-initialization', 'session-recovery'
]

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'has-doctor-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const home = join(root, 'codex')
  const helper = join(home, 'skills', 'obsidian-project-memory', 'scripts')
  const lockDir = join(home, 'obsidian-project-memory', 'clones', 'fixture')
  const config = join(home, 'config.toml')
  const exe = join(root, '#notify fixture.exe')
  mkdirSync(helper, { recursive: true })
  mkdirSync(lockDir, { recursive: true })
  writeFileSync(join(root, 'AGENTS.md'), `Bound folder in the AI-Agent vault (vault-relative JSON): ${JSON.stringify(folder)}\n`)
  manage('install', home)
  writeFileSync(exe, 'fixture only', { mode: 0o700 })
  writeFileSync(config, 'notify = [\n' + JSON.stringify(exe) + ', # comment\n' +
    JSON.stringify(secret) + ',\n]\n[profiles.fixture]\nnotify = []\n')
  const state = {
    folder, branch: secret, head, workingTree: '', pending: null,
    historicalNotes: [{ handoff: true, text: `Git commit ${head}\n${secret}` }]
  }
  writeFileSync(join(helper, 'memory.mjs'), 'console.log(process.env.HAS_DOCTOR_FIXTURE_STATE)')
  writeFileSync(join(helper, 'scope.mjs'), `export function repo() { return {} }
export function stateDir() { return ${JSON.stringify(lockDir)} }`)

  const providers = [...new Set(Object.values(roles).map(role => role.agent))]
  const fixtureState = {
    state, config, exe, lockDir, helper, home, root, providers, skillNames: [...skillNames],
    missingGit: false, missingOrca: false, missingCatalog: false, dirty: false, signature: 'Valid'
  }
  const orca = result => JSON.stringify({ ok: true, result })
  const run = (command, args, options) => {
    if (command === 'git') {
      if (fixtureState.missingGit) throw Error(secret)
      if (args.includes('--version')) return 'git version 2.50'
      if (args.includes('status')) return fixtureState.dirty ? `?? ${secret}` : ''
      if (args.includes('rev-parse')) return head
      if (args.includes('branch')) return secret
    }
    if (command === 'fixture-orca') {
      if (fixtureState.missingOrca) throw Error(secret)
      if (args[0] === 'status') return orca({ runtime: { state: 'ready' } })
      if (args.slice(0, 2).join(' ') === 'agent installed') {
        return orca({ agents: fixtureState.providers.map(id => ({ id, raw: secret })) })
      }
      if (args.slice(0, 2).join(' ') === 'agent models') {
        if (fixtureState.missingCatalog) return orca({ models: [{ id: secret, efforts: [] }] })
        const entries = Object.values(roles).filter(role => role.agent === args[3])
        return orca({ models: [...new Set(entries.map(role => role.model))].map(id => ({
          id, efforts: entries.filter(role => role.model === id).map(role => ({ value: role.effort }))
        })) })
      }
      if (args.slice(0, 2).join(' ') === 'skills installed') {
        return orca({ skills: fixtureState.skillNames.map(name => ({ name, providers: ['codex'] })) })
      }
      if (args.slice(0, 2).join(' ') === 'skills get') return 'worker-start'
    }
    if (command === 'powershell.exe') {
      assert.ok(options.env.HAS_DOCTOR_NOTIFY_EXE.endsWith('#notify fixture.exe'))
      assert.ok(!args.some(arg => arg.includes(fixtureState.exe)))
      return fixtureState.signature
    }
    if (command === process.execPath) {
      if (args[1] === 'start' && fixtureState.memoryError) throw Error(secret)
      const child = spawnSync(command, args, { ...options, env: {
        ...options.env, HAS_DOCTOR_FIXTURE_STATE: JSON.stringify(fixtureState.state)
      }, encoding: 'utf8' })
      if (child.status === 0) return child.stdout
      throw Error(secret)
    }
    throw Error(secret)
  }
  fixtureState.inspect = (platform = process.platform, extra={}) => runDoctor({
    cwd: root, home, env: { ORCA_CLI_COMMAND: 'fixture-orca' }, platform, run,
    hooks:async()=>[], graph:()=>{throw Error(secret)},...extra
  })
  return fixtureState
}

const status = (report, name) => report.checks.find(check => check.name === name)?.status

test('optional parser and hook failures stay visible without exporting diagnostics', async t=>{
  const f=fixture(t)
  const failed=await f.inspect(undefined,{hooks:async()=>{throw Error(secret)}})
  assert.equal(status(failed,'Graphify'),'WARNING')
  assert.equal(status(failed,'Codex hooks'),'UNVERIFIED')
  assert.ok(!JSON.stringify(failed).includes(secret))
  const ok=await f.inspect(undefined,{graph:()=>true,hooks:async()=>[{name:'SessionStart',status:'WARNING',detail:'Review'}]})
  assert.equal(status(ok,'Graphify'),'PASS')
  assert.equal(status(ok,'SessionStart'),'WARNING')
})

test('healthy fixture passes discovery and every role route with secret-free output', async t => {
  const f = fixture(t)
  const before = readFileSync(f.config)
  const report = await f.inspect()
  assert.equal(report.exitCode, 0)
  assert.equal(status(report, 'HAS installation'), 'PASS')
  assert.equal(status(report, 'Orca skill discovery'), 'PASS')
  assert.equal(status(report, 'Orca providers'), 'PASS')
  for (const role of Object.keys(roles)) assert.equal(status(report, `Route ${role}`), 'PASS')
  assert.equal(status(report, 'Observed model'), 'UNVERIFIED')
  assert.equal(status(report, 'Notify executable'), 'PASS')
  assert.equal(status(report, 'Notify signature'), process.platform === 'win32' ? 'PASS' : 'NOT APPLICABLE')
  for (const format of ['human', 'json']) {
    const printed = formatReport(report, format)
    assert.ok(!printed.includes(secret) && !printed.includes(f.exe) && !printed.includes(f.lockDir))
    if (format === 'json') assert.deepEqual(JSON.parse(printed), report)
    else assert.match(printed, /PASS.*HAS installation/)
  }
  assert.deepEqual(readFileSync(f.config), before)
})

test('notify reports missing, malformed, missing target and unsafe signature separately', async t => {
  const f = fixture(t)
  rmSync(f.config)
  let report = await f.inspect()
  assert.equal(status(report, 'Notify config'), 'WARNING')
  assert.equal(report.exitCode, 0)

  writeFileSync(f.config, 'description = """\nnotify = ["ignored"]\n"""\n[profiles.fixture]\nnotify = []')
  assert.equal(status(await f.inspect(), 'Notify config'), 'WARNING')
  for (const content of [
    `notify = "${secret}"`, `notify = ["${secret}", true]`,
    `notify = ["${secret}"\n`, 'notify = []', 'notify = ["a"] junk',
    'notify = ["a"]\n"notify" = ["b"]', 'notify = ["a"]\n[notify]'
  ]) {
    writeFileSync(f.config, content)
    report = await f.inspect()
    assert.equal(status(report, 'Notify config'), 'FAIL', content)
    assert.equal(report.exitCode, 1)
    assert.ok(!formatReport(report, 'json').includes(secret))
  }

  writeFileSync(f.config, "notify = ['" + f.exe + "']")
  assert.equal(status(await f.inspect(), 'Notify executable'), 'PASS')
  if (process.platform === 'win32') {
    f.signature = 'HashMismatch'
    assert.equal(status(await f.inspect(), 'Notify signature'), 'FAIL')
    f.signature = 'NotSigned'
    assert.equal(status(await f.inspect(), 'Notify signature'), 'FAIL')
  }
  rmSync(f.exe)
  assert.equal(status(await f.inspect(), 'Notify executable'), 'FAIL')
})

test('missing dependencies, skills, providers and model efforts are classified independently', async t => {
  const f = fixture(t)
  f.missingGit = true
  f.missingOrca = true
  rmSync(join(f.helper, 'memory.mjs'))
  rmSync(join(f.home, 'skills', 'agent-qa', 'SKILL.md'))
  const incomplete = await f.inspect()
  for (const check of ['Git CLI', 'Orca runtime', 'Memory binding', 'HAS installation']) {
    assert.equal(status(incomplete, check), 'FAIL')
  }
  assert.equal(status(incomplete, 'Project memory helper'), 'WARNING')
  assert.equal(status(incomplete, 'Route developer'), 'UNVERIFIED')
  assert.equal(incomplete.exitCode, 1)

  f.missingOrca = false
  f.providers = f.providers.filter(id => id !== roles.ui.agent)
  f.skillNames.pop()
  f.missingCatalog = true
  const report = await f.inspect()
  assert.equal(status(report, 'Orca skill discovery'), 'FAIL')
  assert.equal(status(report, 'Orca providers'), 'FAIL')
  assert.equal(status(report, 'Route ui'), 'FAIL')
  assert.equal(status(report, 'Route developer'), 'FAIL')
  assert.ok(!formatReport(report, 'json').includes(secret))
})

test('memory checks binding, Git identity, handoff, pending journal and scoped locks', async t => {
  const f = fixture(t)
  f.state = { ...f.state, folder: secret }
  assert.equal(status(await f.inspect(), 'Memory binding'), 'FAIL')
  f.memoryError = true
  assert.equal(status(await f.inspect(), 'Memory binding'), 'FAIL')
  f.memoryError = false
  f.state = { ...f.state, folder, head: secret, branch: 'different' }
  assert.equal(status(await f.inspect(), 'Memory Git identity'), 'FAIL')

  f.state = { ...f.state, head, branch: secret, historicalNotes: [], pending: { note: secret } }
  f.dirty = true
  for (const path of [
    join(f.lockDir, 'binding.lock'),
    join(f.lockDir, 'checkpoint.lock'),
    join(f.home, 'has-clone-' + createHash('sha256').update(f.lockDir).digest('hex') + '.lock'),
    join(f.home, 'has-writer-' + createHash('sha256').update(folder.toLowerCase()).digest('hex') + '.lock')
  ]) {
    writeFileSync(path, secret)
    const report = await f.inspect()
    assert.equal(status(report, 'Git working tree'), 'WARNING')
    assert.equal(status(report, 'Memory handoff'), 'WARNING')
    assert.equal(status(report, 'Memory journal'), 'FAIL')
    assert.equal(status(report, 'Memory locks'), 'FAIL')
    assert.ok(!formatReport(report, 'json').includes(secret))
    assert.equal(readFileSync(path, 'utf8'), secret)
    rmSync(path)
  }
  assert.equal(status(await f.inspect(), 'Memory locks'), 'PASS')
})

test('CLI returns a sanitized JSON report and nonzero exit for failing checks', t => {
  const root = mkdtempSync(join(tmpdir(), 'has-doctor-cli-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const config = join(root, 'config.toml')
  writeFileSync(config, `notify = "${secret}"`)
  const cli = fileURLToPath(new URL('../scripts/doctor.mjs', import.meta.url))
  const env = {
    CODEX_HOME: root, ORCA_CLI_COMMAND: join(root, 'missing-orca'), PATH: root,
    SystemRoot: process.env.SystemRoot ?? ''
  }
  const child = spawnSync(process.execPath, [cli, '--json'], { cwd: root, env, encoding: 'utf8' })
  assert.equal(child.status, 1, child.stderr)
  assert.equal(child.stderr, '')
  assert.ok(!child.stdout.includes(secret) && !child.stdout.includes(root))
  assert.equal(status(JSON.parse(child.stdout), 'Notify config'), 'FAIL')
  assert.equal(readFileSync(config, 'utf8'), `notify = "${secret}"`)
})
