import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {allowed, graphRuntime} from '../skills/hybrid-orchestrator/graphify.mjs'

test('restrict graph inputs and detect unavailable or incompatible runtime',()=>{
  for(const p of ['.env','private.key','config/secrets.js','../app.js','a/.env.py','a:stream.ts','b\\f.py','/api.py','node_modules/foo.js','test.txt','test.PY/../code.ts'])
    assert.equal(allowed(p,'safe'),false,p)
  for(const body of ['API_KEY = "demo"','PRIVATE KEY','password: "x"','let token="test"','sk-'+'0'.repeat(20),'x\0y'])
    assert.equal(allowed('src/main.js',body),false)
  assert.ok(allowed('src/main.js','const a = 1'))
  assert.throws(()=>graphRuntime(()=>{throw Error('missing')}))
  assert.throws(()=>graphRuntime(()=> '0.1'))
})

test('version probe never imports the parser in the source checkout',()=>{
  const calls=[]
  graphRuntime((cmd,args,opts)=>{calls.push({cmd,args,opts});return cmd==='uv'?tmpdir():'0.9.130'})
  assert.doesNotMatch(calls[1].args.join(' '),/from graphify|import graphify/)
  assert.notEqual(calls[1].opts.cwd,process.cwd())
  assert.equal(calls[1].opts.env.CODEX_HOME,undefined)
})

test('optional local Graphify isolates repositories, skips identical builds and rejects stale queries',
  {skip:process.env.HAS_GRAPH_TEST!=='1'},t=>{
    const dir=mkdtempSync(join(tmpdir(),'has-graph-'))
    t.after(()=>rmSync(dir,{recursive:true,force:true}))
    const script=resolve('skills/hybrid-orchestrator/graphify.mjs')
    for(const id of ['one','two']){
      const cwd=join(dir,id)
      execFileSync('git',['init','-q','-b','fixture',cwd])
      const run=(...args)=>execFileSync(process.execPath,[script,...args],{cwd,encoding:'utf8',stdio:'pipe'})
      const git=(...args)=>execFileSync('git',['-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{cwd})
      writeFileSync(join(cwd,'a.py'),'from b import vat\ndef '+id+'(x):\n    return vat(x)\n')
      writeFileSync(join(cwd,'b.py'),'def vat(x):\n    return x*0.2\n')
      writeFileSync(join(cwd,'hidden.py'),'password = "fixture"\n')
      git('add','a.py','b.py','hidden.py')
      git('commit','-qm','base')
      assert.throws(()=>run('query','vat'))
      assert.throws(()=>run('index','hidden.py'))
      assert.match(run('index','a.py','b.py'),/indexed/)
      assert.match(run('index','b.py','a.py'),/unchanged/)
      const answer=run('query',id)
      assert.match(answer,/a\.py/)
      assert.match(answer,/vat/)
      assert.doesNotMatch(answer,/hidden/)
      assert.equal(existsSync(join(cwd,'graphify-out')),false)
      const old=readFileSync(join(cwd,'a.py'))
      git('update-index','--assume-unchanged','a.py')
      writeFileSync(join(cwd,'a.py'),'# hidden edit\n')
      assert.throws(()=>run('query',id))
      git('update-index','--no-assume-unchanged','a.py')
      git('update-index','--skip-worktree','a.py')
      assert.throws(()=>run('query',id))
      git('update-index','--no-skip-worktree','a.py')
      writeFileSync(join(cwd,'a.py'),'# changed\n')
      assert.throws(()=>run('query',id))
      writeFileSync(join(cwd,'a.py'),old)
      git('commit','--allow-empty','-qm','new revision')
      assert.throws(()=>run('query',id))
    }
  })
