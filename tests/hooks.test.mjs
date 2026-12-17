import test from 'node:test'
import assert from 'node:assert/strict'
import {hookChecks} from '../scripts/hooks.mjs'

const hook = {eventName:'sessionStart',pluginId:'ponytail@ponytail',enabled:true,
  trustStatus:'trusted',handlerType:'command',command:'node -e "secret" hooks/ponytail-activate.js',sourcePath:'config'}
const check=(patch={},exists=()=>true)=>hookChecks({data:[{hooks:[{...hook,...patch}],errors:[],warnings:[]}]},exists)
test('Codex trust comes from hooks/list, including disabled and modified hooks',()=>{
  assert.equal(check()[0].status,'PASS')
  for(const trustStatus of ['untrusted','modified']) assert.equal(check({trustStatus})[0].status,'WARNING')
  assert.equal(check({enabled:false})[0].status,'NOT APPLICABLE')
  assert.equal(check({trustStatus:null})[0].status,'UNVERIFIED')
  assert.equal(check({command:'node alternate.js'})[0].status,'UNVERIFIED')
  assert.equal(hookChecks({data:[]})[0].status,'UNVERIFIED')
  assert.doesNotMatch(JSON.stringify(check()),/secret/)
})
test('missing plugin, executable or static Ponytail entry fails without running hooks',()=>{
  for(const command of ['"C:/missing tool/foo.cmd"', 'node -e "code" hooks/ponytail-activate.js'])
    assert.equal(check({command},p=>p==='config'||p==='node')[0].status,'FAIL')
  assert.equal(check({},()=>false)[0].status,'FAIL')
})
