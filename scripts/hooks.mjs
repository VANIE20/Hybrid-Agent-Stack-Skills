import {existsSync,statSync} from 'node:fs'
import {dirname,join,delimiter,isAbsolute,resolve} from 'node:path'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'

// Resolve files without invoking a shell or executing the hook.
function locate(name) {
  if(!name) return
  const paths=isAbsolute(name)?['']:process.env.PATH.split(delimiter).filter(isAbsolute)
  for(const dir of paths) for(const ext of process.platform==='win32'?['','.exe','.cmd','.bat']:['']){
    const file=resolve(dir,name+ext)
    if(statSync(file,{throwIfNoEntry:false})?.isFile()) return file
  }
}
const unknown={name:'Codex hooks',status:'UNVERIFIED',detail:'Inspect /hooks in the current session'}
export function hookChecks(result,exists=locate) {
  const checks=[]
  for(const entry of result?.data??[]){
    if(entry.errors?.length||entry.warnings?.length) checks.push({...unknown,status:'WARNING'})
    for(const h of entry.hooks??[]){
      const pony=h.pluginId==='ponytail@ponytail'
      const name=(pony?'Ponytail':h.pluginId?'Plugin':'Codex')+' '+h.eventName
      const report=(status,detail)=>checks.push({name,status,detail})
      if(!h.enabled){report('NOT APPLICABLE','Disabled'); continue}
      const cmd=h.command?.trim()
      const exe=cmd?.match(/^(?:"([^"]+)"|'([^']+)'|(\S+))/)?.slice(1).find(Boolean)
      const script=pony&&cmd?.match(/ (hooks\/ponytail-[a-z-]+\.js)$/)?.[1]
      if((h.sourcePath&&!exists(h.sourcePath))||(exe&&!exists(exe))||
        (script&&(!h.sourcePath||!exists(resolve(dirname(h.sourcePath),'..',script))))) {
        report('FAIL','Source or executable missing, review /hooks')
      } else if(['untrusted','modified'].includes(h.trustStatus)){
        report('WARNING','Review in /hooks ('+h.trustStatus+')')
      } else if(!['managed','trusted'].includes(h.trustStatus)||!cmd||(pony&&!script)){
        report('UNVERIFIED','Review handler in /hooks')
      } else report('PASS',h.trustStatus)
    }
  }
  return checks.length?checks:[unknown]
}

// One local app-server, hooks/list only. Never start a thread or issue a trust mutation.
export async function inspectHooks(){
  const binary=locate(process.platform==='win32'?'codex.exe':'codex')
  const wrapper=process.platform==='win32'&&locate('codex.cmd')
  const js=wrapper&&join(dirname(wrapper),'node_modules','@openai','codex','bin','codex.js')
  if(!binary&&(!js||!existsSync(js))) return [unknown]
  return new Promise(resolve=>{
    const child=spawn(binary||process.execPath,binary?['app-server']:[js,'app-server'],
      {windowsHide:true,stdio:['pipe','pipe','ignore']})
    const input=createInterface({input:child.stdout})
    const timer=setTimeout(()=>finish(),20000)
    function finish(rows=[unknown]){
      clearTimeout(timer)
      input.close()
      child.stdin.end()
      resolve(rows)
    }
    child.once('error',()=>finish())
    child.stdin.on('error',()=>finish())
    child.once('exit',()=>finish())
    function send(method,params,id){child.stdin.write(JSON.stringify({method,params,id})+'\n')}
    input.on('line',line=>{
      try{
        const r=JSON.parse(line)
        if(r.error) return finish()
        if(r.id===1){
          send('initialized')
          send('hooks/list',{cwds:[process.cwd()]},2)
        }
        if(r.id===2) finish(hookChecks(r.result))
      }catch{finish()}
    })
    send('initialize',{clientInfo:{name:'has_doctor',version:'1'},capabilities:{experimentalApi:true}},1)
  })
}
if(import.meta.main) console.log(JSON.stringify(await inspectHooks()))
