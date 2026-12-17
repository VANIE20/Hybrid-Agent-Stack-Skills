import test from 'node:test'
import assert from 'node:assert/strict'
import {checkMemory, compare} from '../scripts/restart.mjs'

test('fresh session cannot count as reboot and drift cannot pass', () => {
  const before = {boot:'2026-12-11T12:00:00Z',head:'baseline'}
  const after = {...before,boot:'2026-12-14T10:00:00Z'}
  assert.match(compare(before,before),/^Pending/)
  assert.match(compare(before,after),/^Verified/)
  assert.throws(()=>compare(after,before))
  assert.throws(()=>compare(before,{...after,head:'different'}))
})

test('require a clean matching handoff with no pending journal', () => {
  const state = {folder:'Projects/Hybrid-Agent-Stack',head:'abc',branch:'test',pending:null,
    historicalNotes:[{handoff:true,text:'Git commit abc'}]}
  checkMemory(state,'abc','test')
  for (const patch of [{folder:'other'},{pending:{}},{historicalNotes:[]},
    {historicalNotes:[{handoff:true,text:'abc\uFFFD'}]}])
    assert.throws(()=>checkMemory({...state,...patch},'abc','test'))
})
