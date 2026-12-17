import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {withWriter} from '../skills/obsidian-memory/writer.mjs'

test('require a bound coordinator and serialize writes per project across runs', async t => {
  const home = mkdtempSync(join(tmpdir(),'has-writer-'))
  t.after(()=>rmSync(home,{recursive:true}))
  const clone = mkdtempSync(join(home,'clone-'))
  const other = mkdtempSync(join(home,'clone-'))
  const write = (run,folder,work) => withWriter(home,run,run==='run_second'?other:clone,()=>folder,work)
  const no = () => assert.fail('unauthorized write')
  await assert.rejects(write(null,'Projects/A',no),/coordinator/)
  await assert.rejects(write('run_main','../B',no),/project/)
  await write('run_main','Projects/A',async ()=>{
    await assert.rejects(write('run_second','Projects/a',no),/busy/)
    await assert.rejects(write('run_main','Projects/A',no),/busy/)
    assert.equal(await write('run_second','Projects/B',()=>42),42)
    await assert.rejects(withWriter(home,'run_rebind',clone,()=> 'Projects/B',no),/busy/)
    assert.equal(readdirSync(home).filter(f=>f.endsWith('.lock')).length,2)
  })
  await assert.rejects(write('run_main','Projects/A',()=>{throw Error('disk failure')}),/disk failure/)
  assert.deepEqual(readdirSync(clone),[])
  await write('run_main','Projects/A',()=>{})
  assert.deepEqual(readdirSync(other),[])
  assert.equal(readdirSync(home).filter(f=>f.endsWith('.lock')).length,0)
  for (const name of ['binding.lock','checkpoint.lock']) {
    const file=join(clone,name)
    writeFileSync(file,'held')
    await assert.rejects(write('run_main','Projects/A',no),/Existing helper lock/)
    assert.equal(readFileSync(file,'utf8'),'held')
    rmSync(file)
  }
})
