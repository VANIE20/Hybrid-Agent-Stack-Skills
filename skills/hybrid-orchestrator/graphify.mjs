import {execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {lstatSync,readFileSync,writeFileSync,renameSync,mkdtempSync,mkdirSync,rmSync,realpathSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'

const version='0.9.130'
const run=(bin,args,options={})=>execFileSync(bin,args,{encoding:'utf8',stdio:'pipe',windowsHide:true,timeout:120000,maxBuffer:32*1024*1024,...options}).trim()
export function graphRuntime(exec=run){
  const python=join(exec('uv',['tool','dir'],{cwd:tmpdir()}),'graphifyy',...(process.platform==='win32'?['Scripts','python.exe']:['bin','python']))
  const env=process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{}
  if(exec(python,['-I','-B','-c','from importlib.metadata import version; print(version("graphifyy"))'],{cwd:dirname(python),env})!==version)
    throw Error('Graphify version unavailable')
  return python
}

const sensitive=/password|passwd|secret|credential|private.?key|access.?key|api.?key|bearer\s+|(?:token|pwd)\s*["']?\s*[:=]|(?:sk-|gh[pousr]_|AKIA)[\w-]{12,}|[\w+/=-]{64,}|\0|\uFFFD/i
export function allowed(name,body){
  return /^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.(?:py|js|ts|jsx|tsx|mjs)$/i.test(name)&&
    !/(node_modules|vendor|config|auth|token|key|\.env|\.min\.)/i.test(name)&&
    !sensitive.test(name)&&!sensitive.test(body)&&Buffer.byteLength(body)<=512*1024
}

// Restrict the parser to a fresh tree of explicitly selected, reviewed HEAD blobs.
function extract(files){
  const python=graphRuntime()
  const root=mkdtempSync(join(tmpdir(),'has-ast-'))
  try{
    for(const [name,body] of files){
      const dest=join(root,name)
      mkdirSync(dirname(dest),{recursive:true})
      writeFileSync(dest,body,{flag:'wx',mode:0o600})
    }
    const env={HOME:root,USERPROFILE:root,TEMP:root,TMP:root}
    if(process.platform==='win32') env.SystemRoot=process.env.SystemRoot
    const code=[
      'import sys,json,socket',
      'from pathlib import Path',
      'def deny(*args): raise PermissionError("Local AST only")',
      'socket.socket.connect=socket.socket.connect_ex=socket.create_connection=deny',
      'from graphify.extract import extract',
      'r=extract(list(map(Path,json.load(sys.stdin))),root=Path.cwd(),cache_root=Path.cwd()/".cache",parallel=False)',
      'if r.get("failed_sources") or r.get("skipped_sources"): raise ValueError("Incomplete extraction")',
      'print(json.dumps({"nodes":[[n["id"],n["label"],n["source_file"]] for n in r["nodes"]],"edges":[[e["source"],e["relation"],e["target"]] for e in r["edges"]]}))'
    ].join('\n')
    const json=run(python,['-I','-B','-c',code],{cwd:root,env,input:JSON.stringify(files.map(([n])=>n))})
    const graph=JSON.parse(json.split('\n').at(-1))
    if(!graph.nodes.length||graph.nodes.some(([,label,file])=>sensitive.test(label)||!files.some(([n])=>n===file)))
      throw Error('Incomplete or out-of-scope graph')
    return graph
  }finally{rmSync(root,{recursive:true,force:true})}
}

function main([mode,...args]){
  if(!['index','query','status'].includes(mode)||mode==='index'&&!args.length||mode==='query'&&(args.length!==1||!args[0].trim()))
    throw Error('Use index <reviewed files...>, status or query <symbol>')
  if(Object.keys(process.env).some(k=>/^GIT_(DIR|WORK_TREE|COMMON_DIR|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/i.test(k)))
    throw Error('Use a normal Git worktree')
  const git=(...a)=>run('git',['--no-optional-locks','--no-replace-objects','--literal-pathspecs',...a])
  const root=realpathSync(git('rev-parse','--show-toplevel'))
  if(root!==realpathSync('.')) throw Error('Run from checkout root')
  const head=git('rev-parse','HEAD')
  const target=join(git('rev-parse','--absolute-git-dir'),'has-graph.json')
  const stat=lstatSync(target,{throwIfNoEntry:false})
  if(stat&&(!stat.isFile()||stat.nlink!==1||stat.size>32*1024*1024)) throw Error('Unsafe index')
  const previous=stat?JSON.parse(readFileSync(target,'utf8')):null
  const key=createHash('sha256').update(root).digest('hex')
  if(previous&&previous.key!==key) throw Error('Index belongs to another checkout')
  if(mode!=='index'&&(!previous||head!==previous.head||version!==previous.version)) throw Error('Missing or stale index')
  const names=mode==='index'?[...new Set(args)].sort():previous.names
  if(!names.length||names.length>500||names.some(n=>!allowed(n,''))) throw Error('Review explicit code allowlist')
  function changed(){
    const entries=git('ls-files','-v','--',...names).split('\n')
    return entries.length!==names.length||entries.some(line=>!line.startsWith('H '))||
      git('status','--porcelain','--',...names)
  }
  if(changed()) throw Error('Selected files changed or hidden')
  if(mode==='index'&&(!previous||previous.head!==head||previous.version!==version||JSON.stringify(names)!==JSON.stringify(previous.names))){
    let size=0
    const files=names.map(n=>{
      const entry=git('ls-tree',head,'--',n)
      if(!/^100(644|755) blob /.test(entry)||entry.split('\t')[1]!==n) throw Error('Expected tracked regular file')
      const body=execFileSync('git',['--no-replace-objects','cat-file','blob',head+':'+n],{encoding:'utf8',stdio:'pipe',maxBuffer:524288})
      if(!allowed(n,body)||(size+=Buffer.byteLength(body))>16777216) throw Error('Sensitive or oversized input refused')
      return [n,body]
    })
    const graph=extract(files)
    if(head!==git('rev-parse','HEAD')||changed()) throw Error('Checkout changed')
    const tmp=target+'.'+randomUUID()
    writeFileSync(tmp,JSON.stringify({key,head,version,names,...graph}),{flag:'wx',mode:0o600,flush:true})
    renameSync(tmp,target)
    console.log('indexed',head,graph.nodes.length,'nodes',graph.edges.length,'edges')
  }else if(mode==='query'){
    const nodes=new Map(previous.nodes.map(([id,label,file])=>[id,{label,file}]))
    const matches=[...nodes].filter(([,n])=>n.label.toLowerCase().includes(args[0].toLowerCase())).slice(0,25)
    const ids=new Set(matches.map(([id])=>id))
    const edges=previous.edges.filter(([a,,b])=>ids.has(a)||ids.has(b)).slice(0,60)
    console.log(JSON.stringify({head,matches:matches.map(([,n])=>n),edges:edges.map(([a,r,b])=>[nodes.get(a),r,nodes.get(b)])}))
  }else console.log('unchanged',head,names.length,'files')
}
if(import.meta.main)try{main(process.argv.slice(2))}catch{
  console.error('Graph unavailable. Check runtime, checkout root, reviewed tracked files and revision. Refresh with index after changes.')
  process.exitCode=1
}
