import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs,{mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,linkSync,mkdirSync,symlinkSync,readdirSync} from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {manage} from '../scripts/install.mjs'

function temporaryHome(t) {
  const home=mkdtempSync(join(tmpdir(),'has-test-'))
  t.after(()=>rmSync(home,{recursive:true}))
  return home
}

test('preview, discovery drift, repeat, local edit protection and rollback',t=>{
  const home=temporaryHome(t)
  const path=join(home,'AGENTS.md')
  writeFileSync(path,'owner')
  assert.ok(manage('preview',home).length)
  assert.equal(readFileSync(path,'utf8'),'owner')
  assert.throws(()=>manage('validate',home),/Drift/)
  manage('install',home)
  assert.deepEqual(manage('update',home),[])
  const installed=readFileSync(path,'utf8')
  assert.ok(installed.startsWith('owner'))
  writeFileSync(path,'new')
  assert.throws(()=>manage('rollback',home),/Local edit/)
  writeFileSync(path,installed)
  manage('rollback',home)
  assert.equal(readFileSync(path,'utf8'),'owner')
  assert.equal(existsSync(join(home,'skills/agent-qa')),false)
})

test('rollback can retry after partial restoration or journal replacement failure',t=>{
  const home=temporaryHome(t)
  const instructions=join(home,'AGENTS.md')
  const journal=join(home,'has-backup.json')
  const original=Buffer.from('\uFEFFowner \u00e9\r\n')
  writeFileSync(instructions,original)
  manage('install',home)
  const saved=readFileSync(journal)
  const rename=fs.renameSync
  const unlink=fs.unlinkSync
  let blockedPath
  const renameFailure=t.mock.method(fs,'renameSync',(source,target)=>{
    if (target===blockedPath) throw Error('Interrupted replacement')
    rename(source,target)
  })
  const unlinkFailure=t.mock.method(fs,'unlinkSync',path=>{
    if (path===blockedPath) throw Error('Interrupted removal')
    unlink(path)
  })
  syncBuiltinESMExports()
  t.after(()=>{
    renameFailure.mock.restore()
    unlinkFailure.mock.restore()
    syncBuiltinESMExports()
  })

  blockedPath=instructions
  assert.throws(()=>manage('rollback',home),/Interrupted replacement/)
  assert.deepEqual(readFileSync(journal),saved)
  assert.ok(readFileSync(instructions,'utf8').includes('<!-- HAS begin -->'))
  assert.deepEqual(readdirSync(home).sort(),['AGENTS.md','has-backup.json','skills'])

  blockedPath=join(home,'skills/agent-qa/SKILL.md')
  assert.throws(()=>manage('rollback',home),/Interrupted removal/)
  assert.deepEqual(readFileSync(journal),saved)
  assert.deepEqual(readFileSync(instructions),original)
  assert.ok(existsSync(blockedPath))

  blockedPath=journal
  assert.throws(()=>manage('rollback',home),/Interrupted replacement/)
  assert.deepEqual(readFileSync(journal),saved)
  assert.deepEqual(readFileSync(instructions),original)
  assert.equal(existsSync(join(home,'skills/agent-qa')),false)
  assert.deepEqual(readdirSync(home).sort(),['AGENTS.md','has-backup.json','skills'])

  blockedPath=undefined
  manage('rollback',home)
  assert.equal(readFileSync(journal,'utf8'),'[]')
  assert.deepEqual(readFileSync(instructions),original)
})

test('a destination created after preflight wins',t=>{
  const home=temporaryHome(t)
  const path=join(home,'AGENTS.md')
  const original=fs.linkSync
  const race=t.mock.method(fs,'linkSync',(temp,dest)=>{
    if (dest===path) writeFileSync(dest,'concurrent owner',{flag:'wx'})
    return original(temp,dest)
  })
  syncBuiltinESMExports()
  t.after(()=>{race.mock.restore(); syncBuiltinESMExports()})
  assert.throws(()=>manage('install',home),{code:'EEXIST'})
  assert.equal(readFileSync(path,'utf8'),'concurrent owner')
})

test('invalid UTF-8 is rejected before any writes',t=>{
  const home=temporaryHome(t)
  const instructions=join(home,'AGENTS.md')
  const journal=join(home,'has-backup.json')
  const invalid=Buffer.from([0xc3,0x28])
  writeFileSync(instructions,invalid)
  assert.throws(()=>manage('install',home),/Invalid UTF-8.*AGENTS\.md/)
  assert.deepEqual(readFileSync(instructions),invalid)
  assert.deepEqual(readdirSync(home),['AGENTS.md'])

  writeFileSync(instructions,'owner')
  const invalidJournal=Buffer.concat([Buffer.from('[{"before":{},"after":{},"base":"'),invalid,Buffer.from('"}]')])
  writeFileSync(journal,invalidJournal)
  assert.throws(()=>manage('install',home),/Invalid UTF-8.*has-backup\.json/)
  assert.deepEqual(readFileSync(journal),invalidJournal)
  assert.equal(readFileSync(instructions,'utf8'),'owner')
  assert.deepEqual(readdirSync(home).sort(),['AGENTS.md','has-backup.json'])
})

test('hard-linked instructions and journal are rejected before any writes',t=>{
  for (const [name,contents] of [['AGENTS.md','owner'],['has-backup.json','[]']]) {
    const home=temporaryHome(t)
    const target=join(home,'original')
    writeFileSync(target,contents)
    linkSync(target,join(home,name))
    assert.throws(()=>manage('install',home),/Linked destination/)
    assert.equal(readFileSync(target,'utf8'),contents)
    assert.deepEqual(readdirSync(home).sort(),[name,'original'].sort())
  }
})

test('a dangling journal link is rejected before any writes',t=>{
  const home=temporaryHome(t)
  const target=join(home,'original')
  const journal=join(home,'has-backup.json')
  mkdirSync(target)
  symlinkSync(target,journal,'junction')
  rmSync(target,{recursive:true})
  assert.throws(()=>manage('install',home),/Linked destination/)
  assert.deepEqual(readdirSync(home),['has-backup.json'])
})
