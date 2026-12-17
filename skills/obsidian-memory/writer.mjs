import {execFileSync} from 'node:child_process'
import {createHash, randomUUID} from 'node:crypto'
import {lstatSync, readFileSync, unlinkSync, writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'

async function withLock(lock,run,work) {
  const owner = JSON.stringify({run,pid:process.pid,token:randomUUID()})
  try {
    writeFileSync(lock,owner,{flag:'wx',mode:0o600})
  } catch (e) {
    if (e.code === 'EEXIST') throw Error('Project writer busy. Preserve the lock and coordinate with Main.')
    throw e
  }
  try {
    return await work()
  } finally {
    const stat = lstatSync(lock)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size !== owner.length || readFileSync(lock,'utf8') !== owner)
      throw Error('Writer lock changed. Stop and inspect memory start.')
    unlinkSync(lock)
  }
}

export async function withWriter(home,run,state,selectFolder,work) {
  if (!/^run_[\w-]+$/.test(run)) throw Error('Only a bound Orca coordinator may write. Send a draft to Main.')
  // Protect binding selection against a concurrent rebind, even to a different destination.
  const clone = createHash('sha256').update(state).digest('hex')
  return withLock(join(home,'has-clone-'+clone+'.lock'),run,()=>{
    for (const file of ['binding.lock','checkpoint.lock']) {
      if (lstatSync(join(state,file),{throwIfNoEntry:false})) throw Error('Existing helper lock. Wait for its owner and inspect start.')
    }
    const folder = selectFolder()
    if (!/^Projects\/[^/\\]+$/.test(folder)) throw Error('Expected an exact project folder')
    const key = createHash('sha256').update(folder.normalize().toLowerCase()).digest('hex')
    return withLock(join(home,'has-writer-'+key+'.lock'),run,work)
  })
}

async function main() {
  const [action,folder] = process.argv.slice(2)
  if (!['setup','checkpoint','retry','recover'].includes(action)) throw Error('Use memory.mjs directly for read-only operations.')
  const home = process.env.CODEX_HOME || join(homedir(),'.codex')
  const scripts = join(home,'skills','obsidian-project-memory','scripts')
  const response = JSON.parse(execFileSync(process.env.ORCA_CLI_COMMAND || 'orca',
    ['orchestration','run-current','--environment','local','--json'],{encoding:'utf8',windowsHide:true}))
  const {repo,readBinding,stateDir} = await import(pathToFileURL(join(scripts,'scope.mjs')))
  const checkout = repo()
  const target = () => action === 'setup' ? folder : readBinding(checkout).folder
  await withWriter(home,response.ok && response.result.runId,stateDir(checkout),target,
    () => import(pathToFileURL(join(scripts,'memory.mjs'))))
}

if (import.meta.main) main().catch(error=>{
  console.error(error.message)
  process.exitCode=1
})
