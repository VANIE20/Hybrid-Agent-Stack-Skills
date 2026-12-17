import test from 'node:test'
import assert from 'node:assert/strict'
import {route, prompt, roles, checkTeam, verifyLaunch} from '../skills/hybrid-orchestrator/dispatch.mjs'

const task = {project:'demo', role:'developer', objective:'fix', context:'node',
  decisions:'preserve API', inputs:'plan: check blank', scope:'demo', files:['src/a.js'],
  accept:'blank returns empty', verify:'node --test', deps:['task_a'], attempt:0}

test('keep the Main preference separate from worker routes',()=>{
  assert.equal(roles.main.skill,'hybrid-orchestrator')
  assert.ok(typeof roles.main.agent === 'string' && roles.main.agent.length > 0)
  assert.ok(typeof roles.main.model === 'string' && roles.main.model.length > 0)
  assert.throws(()=>route('main',[],[]))
})

test('every role loads its actual skill and carries the handoff', () => {
  for (const [role,r] of Object.entries(roles)) {
    if (role === 'main') continue
    const spec = prompt({...task,role,files:[]})
    assert.ok(spec.includes('name: '+r.skill))
    assert.ok(spec.includes(task.inputs))
    assert.ok(spec.includes('worker_done'))
    const efforts = r.effort ? [{value:r.effort}] : []
    assert.equal(route(role,[{id:r.agent}],[{id:r.model,efforts}]),r)
  }
})

test('missing provider, model or effort never substitutes', () => {
  assert.throws(()=>route('qa',[],[]), /provider/)
  for (const models of [[],[{id:roles.qa.model,efforts:[]}]])
    assert.throws(()=>route('qa',[{id:'codex'}],models), /approval/)
})

test('reject invalid dependencies, scope, read-only writes and excess attempts', () => {
  for (const patch of [{deps:['x']},{scope:''},{files:['../a']},{role:'qa'},{attempt:4}])
    assert.throws(()=>prompt({...task,...patch}))
  assert.ok(prompt({...task,attempt:3}).includes('src/a.js'))
  for (const file of ['.', 'src/.', 'a/', 'a//b', '.git/config', 'tests', 'dir/../a',
    'NUL.txt','aux','a/COM1.log','prn .txt','LPT².txt','conin$'])
    assert.throws(()=>prompt({...task,files:[file]}), /exact relative/)
})

test('serialize writers and bound concurrent readers', () => {
  const live = {terminalState:'active'}
  assert.throws(()=>checkTeam(task,[live]), /Serialize/)
  checkTeam({...task,files:[]},[live])
  assert.throws(()=>checkTeam({...task,files:[]},[live,live]), /limit/)
})

test('verify launch identity and effective route before accepting results', () => {
  const receipt = {taskId:'task_a',dispatchId:'ctx_b',runId:'run_test'}
  const launch = {requested:roles.qa,effective:{...roles.qa}}
  const detail = {dispatch:{id:'ctx_b',taskId:'task_a',runId:'run_test'},worker:{...receipt,startOptions:{launch}}}
  const req = {run:'run_test',role:'qa'}
  assert.equal(verifyLaunch(req,receipt,detail).model,roles.qa.model)
  assert.throws(()=>verifyLaunch(req,{...receipt,taskId:'wrong'},detail))
  launch.effective.effort='low'
  assert.throws(()=>verifyLaunch(req,receipt,detail),/mismatch/)
})
