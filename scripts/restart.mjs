import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const run = (exe, ...args) => execFileSync(exe, args, {
  cwd: join(import.meta.dirname, '..'), encoding: 'utf8', windowsHide: true
}).trim()
const hash = bytes => createHash('sha256').update(bytes).digest('hex')

export function checkMemory(state, head, branch) {
  assert.equal(state.folder, 'Projects/Hybrid-Agent-Stack', 'Unexpected memory binding')
  assert.equal(state.branch, branch)
  assert.equal(state.head, head)
  assert.equal(state.pending, null, 'Review the pending memory journal first')
  assert.ok(state.historicalNotes.some(note => note.handoff && note.text.includes(head)),
    'No handoff for current HEAD')
  assert.ok(state.historicalNotes.every(note => !note.text.includes('\uFFFD')),
    'Possible decoding damage in memory. Inspect before writing.')
}

export function compare(previous, current) {
  const { boot, ...baseline } = previous
  const { boot: now, ...live } = current
  assert.match(boot, /^\d{4}-\d\d-\d\dT/)
  assert.deepEqual(live, baseline, 'Environment or handoff changed. Review before resuming.')
  if (now === boot) return 'Pending. Windows is still on the baseline boot.'
  assert.ok(Date.parse(now) > Date.parse(boot), 'Cannot establish a later Windows boot')
  return 'Verified a later Windows boot with matching HAS, Git and memory.'
}

if (import.meta.main) {
  const mode = process.argv[2]
  assert.ok(['prepare','check'].includes(mode), 'Use prepare or check')
  const git = (...args) => run('git', ...args)
  const path = git('rev-parse','--path-format=absolute','--git-path','has-restart.json')
  const home = process.env.CODEX_HOME || join(homedir(),'.codex')
  const memory = join(home,'skills','obsidian-project-memory','scripts','memory.mjs')
  const head = git('rev-parse','HEAD')
  const branch = git('symbolic-ref','--short','HEAD')
  assert.equal(git('status','--porcelain'), '', 'Inspect uncommitted changes before restart verification')
  const state = JSON.parse(run(process.execPath,memory,'start'))
  checkMemory(state,head,branch)
  const validation = run(process.execPath,'scripts/install.mjs','validate')
  assert.ok(validation.includes('11 Codex skills discovered'))
  console.log(validation)
  const boot = run('powershell.exe','-NoProfile','-NonInteractive','-Command',
    '(Get-CimInstance Win32_OperatingSystem).LastBootUpTime.ToUniversalTime().ToString("o")')
  assert.ok(Number.isFinite(Date.parse(boot)), 'Missing Windows boot timestamp')
  const snapshot = {
    boot, head, branch, orca: run(process.env.ORCA_CLI_COMMAND || 'orca','--version'),
    config: hash(readFileSync(join(home,'config.toml'))),
    instructions: hash(readFileSync(join(home,'AGENTS.md'))),
    helper: hash(readFileSync(memory)),
    handoff: hash(JSON.stringify(state.historicalNotes))
  }
  if (mode === 'prepare') {
    writeFileSync(path,JSON.stringify(snapshot),{flag:'wx',mode:0o600,flush:true})
    console.log('Baseline saved locally.',branch,head,boot)
  } else {
    console.log(compare(JSON.parse(readFileSync(path,'utf8')),snapshot))
  }
}
