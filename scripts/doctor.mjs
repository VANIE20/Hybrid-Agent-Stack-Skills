import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { accessSync, constants, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { globSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { inspectHooks } from './hooks.mjs'
import { graphRuntime } from '../skills/hybrid-orchestrator/graphify.mjs'

const skillNames = [
  'agent-development', 'agent-planning', 'agent-qa', 'agent-security', 'agent-ui-ux',
  'git-checkpoint', 'hybrid-orchestrator', 'model-routing', 'obsidian-memory',
  'project-initialization', 'session-recovery'
]
const decode = new TextDecoder('utf-8', { fatal: true })

function detectExpectedFolder(cwd) {
  try {
    const text = readFileSync(join(cwd, 'AGENTS.md'), 'utf8')
    const match = text.match(/Bound folder in the AI-Agent vault \(vault-relative JSON\):\s*("(?:\\.|[^"\\])*")/)
    if (!match) return null
    const parsed = JSON.parse(match[1])
    return /^Projects\/[^/\\]+$/.test(parsed) ? parsed : null
  } catch {
    return null
  }
}

function runCommand(executable, args, options) {
  const child = spawnSync(executable, args, {
    ...options, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8',
    timeout: 15000, maxBuffer: 4 * 1024 * 1024, windowsHide: true
  })
  if (child.status !== 0 || child.error) throw Error('Diagnostic command failed')
  return child.stdout
}

async function probe(work) {
  try {
    return await work()
  } catch {
    return undefined
  }
}

// Tokenize the root setting without treating config text as an executable command.
function readNotify(text) {
  const tokens = text.match(/"""(?:\\[\s\S]|(?!""")[\s\S])*?"""|'''[\s\S]*?'''|"(?:\\[^\r\n]|[^"\\\r\n])*"|'[^'\r\n]*'|#[^\r\n]*|\r?\n|[ \t]+|[\[\]{},=.]|[^\s"'#\[\]{},=.]+|[^\s]/g) ?? []
  const nesting = []
  let inTable = false
  let found
  let statement = []
  for (const token of [...tokens, '\n']) {
    if (/^[ \t#]/.test(token)) continue
    if (/^\r?\n$/.test(token)) {
      if (nesting.length) continue
      if (statement[0] === '[') {
        const key = statement[1] === '[' ? statement[2] : statement[1]
        if (isNotifyKey(key)) throw Error('Expected a notify array')
        inTable = true
      } else if (!inTable && isNotifyKey(statement[0])) {
        if (found || statement[1] !== '=' || statement[2] !== '[' || statement.at(-1) !== ']') {
          throw Error('Expected one notify array')
        }
        const values = statement.slice(3, -1)
        found = values.filter((token, index) => {
          if (index % 2 === 0) return true
          if (token !== ',') throw Error('Expected a comma between arguments')
          return false
        }).map(decodeString)
        if (!found[0]?.trim() || found.some(value => value.includes('\0'))) {
          throw Error('Expected an executable and valid arguments')
        }
      }
      statement = []
      continue
    }
    statement.push(token)
    if (token === '[' || token === '{') nesting.push(token)
    if (token === ']' || token === '}') {
      const opening = nesting.pop()
      if (opening !== (token === ']' ? '[' : '{')) throw Error('Unbalanced configuration')
    }
  }
  if (nesting.length) throw Error('Unbalanced configuration')
  return found
}

function isNotifyKey(token) {
  if (token === 'notify') return true
  if (!token?.startsWith('"') && !token?.startsWith("'")) return false
  return decodeString(token) === 'notify'
}

function decodeString(token) {
  const quote = token[0]
  if (!['"', "'"].includes(quote) || token.length < 2 || !token.endsWith(quote)) {
    throw Error('Expected a TOML string')
  }
  const multiline = token.startsWith(quote.repeat(3))
  const width = multiline ? 3 : 1
  let body = token.slice(width, -width)
  if (multiline) body = body.replace(/^\r?\n/, '')
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body)) throw Error('Invalid control character')
  if (quote === "'") return body

  const escapes = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' }
  return body.replace(/\\(?:u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8}|[ \t]*\r?\n[ \t\r\n]*|[\s\S]|$)/g, escape => {
    const value = escape.slice(1)
    if (Object.hasOwn(escapes, value)) return escapes[value]
    if (multiline && value.includes('\n')) return ''
    if (/^(?:u[0-9a-fA-F]{4}|U[0-9a-fA-F]{8})$/.test(value)) {
      const point = Number.parseInt(value.slice(1), 16)
      if (point <= 0x10ffff && (point < 0xd800 || point > 0xdfff)) return String.fromCodePoint(point)
    }
    throw Error('Invalid TOML escape')
  })
}

function notifyExecutable(command, cwd, platform, env) {
  const windows = platform === 'win32'
  const paths = windows ? win32 : posix
  const pathValue = Object.entries(env).find(([key]) => windows ? key.toUpperCase() === 'PATH' : key === 'PATH')?.[1]
  const extensions = windows ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';') : ['']
  const hasPath = windows ? /[\\/:]/.test(command) : command.includes('/')
  const locations = hasPath ? [paths.resolve(cwd, command)] :
    (pathValue ?? '').split(paths.delimiter).filter(Boolean).map(dir => paths.resolve(cwd, dir, command))
  for (const location of locations) {
    if (windows && !/^[a-z]:[\\/][^:]*$/i.test(location)) continue
    const extension = paths.extname(location).toLowerCase()
    const candidates = windows && extension ? (extensions.includes(extension) ? [''] : []) : extensions
    for (const suffix of candidates) {
      const file = location + suffix
      try {
        if (!statSync(file).isFile()) continue
        const target = realpathSync.native(file)
        if (windows && !/^[a-z]:[\\/][^:]*$/i.test(target)) continue
        accessSync(target, windows ? constants.F_OK : constants.X_OK)
        return target
      } catch {
        // Continue searching PATH for an accessible executable file.
      }
    }
  }
}

async function inspectNotify(add, { home, cwd, env, platform, run }) {
  let args
  try {
    const config = join(home, 'config.toml')
    const info = lstatSync(config, { throwIfNoEntry: false })
    if (!info) {
      add('Notify config', 'WARNING', 'Codex config is missing.')
      return
    }
    if (!info.isFile() || info.size > 2 * 1024 * 1024) throw Error('Config is not a readable regular file')
    args = readNotify(decode.decode(readFileSync(config)))
  } catch {
    add('Notify config', 'FAIL', 'Could not read a valid top-level notify string array.')
    return
  }
  if (!args) {
    add('Notify config', 'WARNING', 'No top-level notify command is configured.')
    return
  }
  add('Notify config', 'PASS', 'Top-level notify is a string array.')
  const executable = notifyExecutable(args[0], cwd, platform, env)
  if (!executable) {
    add('Notify executable', 'FAIL', 'The configured executable could not be resolved.')
    return
  }
  add('Notify executable', 'PASS', 'The configured executable exists.')
  if (platform !== 'win32') {
    add('Notify signature', 'NOT APPLICABLE', 'Authenticode verification applies on Windows.')
    return
  }
  const signature = await probe(() => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "(Get-AuthenticodeSignature -LiteralPath $env:HAS_DOCTOR_NOTIFY_EXE -ErrorAction Stop).Status.ToString()"
  ], { cwd, env: { ...env, HAS_DOCTOR_NOTIFY_EXE: executable } }).trim())
  if (signature === 'Valid') add('Notify signature', 'PASS', 'Authenticode signature is valid.')
  else if (['NotSigned', 'HashMismatch', 'NotTrusted', 'NotSupportedFileFormat', 'Incompatible'].includes(signature)) {
    add('Notify signature', 'FAIL', 'Authenticode did not accept the configured executable.')
  } else add('Notify signature', 'UNVERIFIED', 'Authenticode status could not be established.')
}

async function inspectGit(add, git) {
  if (!await probe(() => git('--version'))) {
    add('Git CLI', 'FAIL', 'Git could not be run.')
    add('Git working tree', 'UNVERIFIED', 'Git is unavailable.')
    return
  }
  add('Git CLI', 'PASS', 'Git is available.')
  const identity = await probe(() => ({
    branch: git('branch', '--show-current') || null,
    head: git('rev-parse', '--verify', 'HEAD^{commit}'),
    workingTree: git('status', '--porcelain=v1', '--untracked-files=normal')
  }))
  if (!identity || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(identity.head)) {
    add('Git working tree', 'FAIL', 'Could not read checkout status and HEAD.')
    return
  }
  if (!identity.branch) add('Git working tree', 'WARNING', 'HEAD is detached.')
  else if (identity.workingTree) add('Git working tree', 'WARNING', 'The checkout has uncommitted changes.')
  else add('Git working tree', 'PASS', 'The checkout is clean.')
  return identity
}

async function inspectMemory(add, identity, { home, cwd, env, run }) {
  const folder = detectExpectedFolder(cwd)
  const scripts = join(home, 'skills', 'obsidian-project-memory', 'scripts')
  const memory = join(scripts, 'memory.mjs')
  const helper = await probe(() => lstatSync(memory).isFile())
  add('Project memory helper', helper ? 'PASS' : 'WARNING',
    helper ? 'The installed helper exists.' : 'Optional obsidian-project-memory helper is not installed.')
  if (!folder) {
    add('Memory binding', 'NOT APPLICABLE', 'No Obsidian project binding declared in AGENTS.md for this checkout.')
    add('Memory Git identity', 'NOT APPLICABLE', 'No Obsidian project binding declared in this checkout.')
    add('Memory handoff', 'NOT APPLICABLE', 'No Obsidian project binding declared in this checkout.')
    add('Memory journal', 'NOT APPLICABLE', 'No Obsidian project binding declared in this checkout.')
    add('Memory locks', 'NOT APPLICABLE', 'No Obsidian project binding declared in this checkout.')
    return
  }
  const start = helper ? await probe(() => JSON.parse(run(process.execPath, [memory, 'start'], { cwd, env }))) : undefined
  const bound = start?.folder === folder
  if (!helper) add('Memory binding', 'FAIL', 'The project memory helper is required for a bound checkout.')
  else if (!bound) add('Memory binding', 'FAIL', 'The helper did not confirm the expected project binding.')
  else add('Memory binding', 'PASS', 'The helper confirmed the expected project binding.')

  if (bound && identity) {
    const match = start.branch === identity.branch && start.head === identity.head
    add('Memory Git identity', match ? 'PASS' : 'FAIL',
      match ? 'The helper and Git agree on branch and HEAD.' : 'The helper and Git disagree on branch or HEAD.')
    const notes = start.historicalNotes
    if (!Array.isArray(notes)) add('Memory handoff', 'UNVERIFIED', 'The helper did not return historical notes.')
    else if (notes.some(note => typeof note?.text !== 'string' || note.text.includes('\uFFFD'))) {
      add('Memory handoff', 'FAIL', 'The returned notes contain malformed or damaged text.')
    } else if (match && notes.some(note => note.handoff === true && note.text.includes(identity.head))) {
      add('Memory handoff', 'PASS', 'The branch handoff references the current HEAD.')
    } else add('Memory handoff', 'WARNING', 'A matching branch handoff was unavailable.')
  } else {
    add('Memory Git identity', 'UNVERIFIED', 'Both a confirmed binding and Git identity are required.')
    add('Memory handoff', 'UNVERIFIED', 'A bound checkout identity was unavailable.')
  }

  if (!bound || start.pending === undefined) add('Memory journal', 'UNVERIFIED', 'Pending journal status was unavailable.')
  else if (start.pending === null) add('Memory journal', 'PASS', 'No pending memory journal was reported.')
  else add('Memory journal', 'FAIL', 'A pending memory journal needs review.')

  const hash = value => createHash('sha256').update(value).digest('hex')
  const lockState = await probe(() => {
    const hasLock = path => Boolean(lstatSync(path, { throwIfNoEntry: false }))
    const projectLock = join(home, 'has-writer-' + hash(folder.normalize().toLowerCase()) + '.lock')
    if (hasLock(projectLock)) return true
    if (!helper || !identity) return undefined
    const scope = join(scripts, 'scope.mjs')
    if (!lstatSync(scope).isFile()) return undefined
    const script = "import { pathToFileURL } from 'node:url'; " +
      "const { repo, stateDir } = await import(pathToFileURL(process.argv[1])); " +
      "console.log(JSON.stringify(stateDir(repo())));"
    const stateDir = JSON.parse(run(process.execPath, ['--input-type=module', '-e', script, scope], { cwd, env }))
    return [
      join(stateDir, 'binding.lock'), join(stateDir, 'checkpoint.lock'),
      join(home, 'has-clone-' + hash(stateDir) + '.lock')
    ].some(hasLock)
  })
  if (lockState === undefined) add('Memory locks', 'UNVERIFIED', 'The scoped lock state could not be checked.')
  else if (lockState) add('Memory locks', 'FAIL', 'A project, clone, binding or checkpoint lock exists.')
  else add('Memory locks', 'PASS', 'No scoped writer or helper lock was found.')
}

async function inspectOrca(add, orca, request, env) {
  const status = await probe(() => request('status'))
  const ready = status?.runtime?.state === 'ready'
  add('Orca runtime', ready ? 'PASS' : 'FAIL',
    ready ? 'The local Orca runtime is ready.' : 'The local Orca runtime could not be confirmed ready.')

  const guide = await probe(() => orca('skills', 'get', 'orchestration', '--full'))
  add('Orca orchestration', guide?.includes('worker-start') ? 'PASS' : 'FAIL',
    guide?.includes('worker-start') ? 'The bundled worker orchestration guide is available.' :
      'The bundled worker orchestration guide could not be verified.')

  const skills = (await probe(() => request('skills', 'installed')))?.skills
  if (!Array.isArray(skills)) add('Orca skill discovery', 'UNVERIFIED', 'The installed skill list was unavailable.')
  else {
    const missing = skillNames.filter(name => !skills.some(skill =>
      skill?.name === name && Array.isArray(skill.providers) && skill.providers.includes('codex')))
    add('Orca skill discovery', missing.length ? 'FAIL' : 'PASS',
      missing.length ? 'Skills missing from Codex discovery — ' + missing.join(', ') : 'Codex discovers all 11 HAS skills.')
  }

  const installation = await probe(async () => {
    const { manage } = await import('./install.mjs')
    manage('validate', env.CODEX_HOME)
    return true
  })
  add('HAS installation', installation ? 'PASS' : 'FAIL',
    installation ? 'The global instruction block and installed HAS skills match source.' :
      'Installer validation could not confirm global instruction and skill integrity.')

  const registry = await probe(async () => (await import('../skills/hybrid-orchestrator/dispatch.mjs')).roles)
  if (!registry) {
    add('Role registry', 'FAIL', 'The role registry could not be read.')
    return
  }
  const agents = (await probe(() => request('agent', 'installed')))?.agents
  const providers = [...new Set(Object.values(registry).map(role => role.agent))]
  const installed = agent => agents.some(entry => entry?.id === agent)
  if (!Array.isArray(agents)) add('Orca providers', 'UNVERIFIED', 'The installed provider list was unavailable.')
  else if (providers.every(installed)) add('Orca providers', 'PASS', 'All configured providers are installed.')
  else add('Orca providers', 'FAIL', 'One or more configured providers are missing.')
  const catalogs = new Map()
  for (const agent of providers) {
    if (Array.isArray(agents) && installed(agent)) {
      catalogs.set(agent, (await probe(() => request('agent', 'models', '--agent', agent)))?.models)
    }
  }
  for (const [role, { agent, model, effort }] of Object.entries(registry)) {
    const name = 'Route ' + role
    if (!Array.isArray(agents)) add(name, 'UNVERIFIED', 'The installed provider list was unavailable.')
    else if (!catalogs.has(agent)) add(name, 'FAIL', 'The configured provider is unavailable.')
    else if (!Array.isArray(catalogs.get(agent))) add(name, 'UNVERIFIED', 'The provider model catalog was unavailable.')
    else {
      const offered = catalogs.get(agent).find(entry => entry?.id === model)
      const offeredEfforts = Array.isArray(offered?.efforts) ? offered.efforts : []
      const allowed = Boolean(offered) && (effort ? offeredEfforts.some(entry => entry?.value === effort) : !offeredEfforts.length)
      add(name, allowed ? 'PASS' : 'FAIL',
        allowed ? 'The provider offers the configured model and effort.' : 'The configured model or effort is absent. Run node scripts/configure-models.mjs --write to auto-configure.')
    }
  }
}

// Only the current Codex thread, never another session's last-used model.
async function observe(home, cwd, id) {
  if (!/^[0-9a-f-]{36}$/i.test(id ?? '')) return
  const sessions = join(home, 'sessions')
  const files = globSync('????/??/??/rollout-*-' + id + '.jsonl', { cwd: sessions })
  if (files.length !== 1) return
  const file = join(sessions, files[0])
  if (!lstatSync(file).isFile()) return
  const handle = await open(file, 'r')
  try {
    const { size } = await handle.stat()
    const buffer = Buffer.alloc(Math.min(size, 8 * 1024 * 1024))
    await handle.read(buffer, 0, buffer.length, size - buffer.length)
    const line = buffer.toString().split('\n').findLast(s => s.includes('"type":"turn_context"'))
    const event = JSON.parse(line)
    if (event.type !== 'turn_context' || event.payload.cwd !== cwd) return
    const { main } = (await import('../skills/hybrid-orchestrator/dispatch.mjs')).roles
    return event.payload.model === main.model && event.payload.effort === main.effort
  } finally {
    await handle.close()
  }
}

export async function runDoctor({
  cwd = process.cwd(), home = process.env.CODEX_HOME || join(homedir(), '.codex'),
  env = process.env, platform = process.platform, run = runCommand,
  hooks = inspectHooks, graph = graphRuntime
} = {}) {
  const checks = []
  const add = (name, status, detail) => checks.push({ name, status, detail })
  const childEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !/^GIT_/i.test(key)))
  childEnv.CODEX_HOME = home
  childEnv.GIT_OPTIONAL_LOCKS = '0'
  childEnv.GIT_TERMINAL_PROMPT = '0'
  const options = { cwd, env: childEnv }
  const git = (...args) => run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], options).trim()
  const orca = (...args) => run(env.ORCA_CLI_COMMAND || 'orca', [...args, '--environment', 'local'], options)
  const request = (...args) => {
    const response = JSON.parse(orca(...args, '--json'))
    if (response?.ok !== true) throw Error('Orca query failed')
    return response.result
  }

  add('Node runtime', 'PASS', 'Node is running the doctor.')
  const identity = await inspectGit(add, git)
  await inspectOrca(add, orca, request, childEnv)
  const observed = await probe(() => observe(home, cwd, env.CODEX_THREAD_ID))
  if (observed === undefined) add('Observed model', 'UNVERIFIED', 'No current thread evidence for this checkout.')
  else add('Observed model', observed ? 'PASS' : 'WARNING',
    observed ? 'Current turn matches the Main model and effort.' : 'Current turn differs from Main. Check whether this is a worker.')
  await inspectMemory(add, identity, { ...options, home, run })
  await inspectNotify(add, { ...options, home, platform, run })
  const entries = await probe(hooks)
  if (entries) checks.push(...entries)
  else add('Codex hooks', 'UNVERIFIED', 'Review /hooks manually.')
  const available = await probe(graph)
  add('Graphify', available ? 'PASS' : 'WARNING',
    available ? 'Pinned optional Graphify distribution found.' : 'Optional Graphify unavailable or incompatible. Use source search.')
  return { checks, exitCode: checks.some(check => check.status === 'FAIL') ? 1 : 0 }
}

export function formatReport(report, format = 'human') {
  if (format === 'json') return JSON.stringify(report, null, 2)
  return report.checks.map(({ name, status, detail }) => status + '  ' + name + ' — ' + detail).join('\n')
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length === 1 && args[0] !== '--json')) {
    console.error('Usage: node scripts/doctor.mjs [--json]')
    process.exitCode = 2
  } else {
    try {
      const report = await runDoctor()
      console.log(formatReport(report, args[0] ? 'json' : 'human'))
      process.exitCode = report.exitCode
    } catch {
      const report = {
        checks: [{ name: 'Doctor', status: 'FAIL', detail: 'The diagnostic could not finish.' }],
        exitCode: 1
      }
      console.log(formatReport(report, args[0] ? 'json' : 'human'))
      process.exitCode = 1
    }
  }
}
