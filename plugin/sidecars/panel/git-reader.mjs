/* Read operations stay separate from explicit local stage and commit actions. */
import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { localFilePath } from './preview-files.mjs';
const base = ['--literal-pathspecs','--no-pager','--no-optional-locks','-c','core.fsmonitor=false','-c','color.ui=false','-c','core.quotePath=false'];
function git(cwd,args,{partial=false}={}) {
  return new Promise((resolve,reject)=>{
    execFile('git',[...base,'-C',cwd,...args],{encoding:'utf8',timeout:12000,maxBuffer:1024*1024,windowsHide:true,env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_COUNT:'0'}},(error,stdout,stderr)=>{
      if(error){
        if(partial && error.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')return resolve({text:stdout,truncated:true});
        if(error.code==='ENOENT')return reject(Error('没有找到 Git，请先安装 Git 后重试。'));
        if(/not a git repository/i.test(stderr))return reject(Error('当前目录不属于 Git 仓库，请选择项目仓库。'));
        return reject(Error(error.killed?'Git 查询超时，请缩小查询范围后重试。':'Git 查询失败：'+String(stderr||error.message).slice(0,500)));
      }
      resolve({text:stdout,truncated:false});
    });
  });
}
async function repoAt(value){const local=localFilePath(value);let dir=await realpath(local).catch(error=>error.code==='ENOENT'?realpath(path.dirname(local)):Promise.reject(error));if(!(await stat(dir)).isDirectory())dir=path.dirname(dir);return (await git(dir,['rev-parse','--show-toplevel'])).text.trim();}
function relativeFile(value){if(typeof value!=='string'||!value||value.includes('\0')||value.includes('\\')||path.posix.isAbsolute(value)||value.split('/').includes('..'))throw Error('历史文件路径必须位于仓库内。');return value;}
function hash(value){if(typeof value!=='string'||!(/^[a-f\d]{40}$|^[a-f\d]{64}$/i).test(value))throw Error('请选择列表中的有效提交。');return value;}
export async function gitRead(request) {
  if(!request||typeof request!=='object')throw Error('Git 查询参数无效。');
  if(!['status','history','commit','diff','file','working'].includes(request.action))throw Error('仅支持只读 Git 状态、历史和差异查询。');
  const root=await repoAt(request.path);
  if(request.action==='status'){
    const result=await git(root,['status','--short','--untracked-files=normal','--']);
    return {root,text:result.text,clean:!result.text.trim()};
  }
  if(request.action==='history'){
    const refs=(await git(root,['for-each-ref','--format=%(refname)','refs/heads/','refs/remotes/'])).text.trim().split('\n').filter(Boolean);
    const ref=request.ref||'HEAD';
    if(ref!=='HEAD'&&!refs.includes(ref))throw Error('所选分支不存在，请刷新分支列表。');
    let revision;
    try{revision=(await git(root,['rev-parse','--verify','--end-of-options',ref+'^{commit}'])).text.trim();}
    catch(error){if(ref==='HEAD'&&!refs.length)return {root,refs,commits:[],hasMore:false,empty:true};throw error;}
    const skip=Number.isSafeInteger(request.skip)&&request.skip>=0?Math.min(request.skip,100000):0;
    const args=['log','--date=iso-strict','--format=%H%x00%h%x00%an%x00%aI%x00%s','--max-count=31',`--skip=${skip}`,revision,'--'];
    if(request.file)args.push(relativeFile(request.file));
    const lines=(await git(root,args)).text.split('\n').filter(Boolean);
    const commits=lines.slice(0,30).map(line=>{const [id,short,author,date,...subject]=line.split('\0');return {id,short,author,date,subject:subject.join(' ')};});
    return {root,refs,ref,commits,hasMore:lines.length>30};
  }
  if(request.action==='working'){const args=['diff',...(request.staged?['--cached']:[]),'--no-ext-diff','--no-textconv','--stat','--patch','--'];if(request.file)args.push(relativeFile(request.file));return {root,...await git(root,args,{partial:true})};}
  const revision=hash(request.commit);
  if(request.action==='diff')return {root,...await git(root,['show','--format=','--first-parent','--no-ext-diff','--no-textconv','--patch',revision,'--',relativeFile(request.file)],{partial:true})};
  if(request.action==='commit') {
    const files=(await git(root,['diff-tree','--root','--no-commit-id','--name-only','-r','-m','-z',revision,'--'])).text.split('\0').filter(Boolean);
    const statText=(await git(root,['show','--format=','--first-parent','--numstat','--no-renames','-z',revision,'--'])).text;
    const stats=statText.split('\0').filter(Boolean).map(row=>{const [added,deleted,...name]=row.split('\t');return {file:name.join('\t'),added:added==='-'?null:Number(added),deleted:deleted==='-'?null:Number(deleted),binary:added==='-'||deleted==='-'};});
    const args=['show',request.summaryOnly?'--format=%h %s':'--format=fuller','--first-parent','--no-ext-diff','--no-textconv','--stat'];if(!request.summaryOnly)args.push('--patch');args.push(revision,'--');
    return {root,stats,files:[...new Set([...stats.map(s=>s.file),...files])],...await git(root,args,{partial:true})};
  }
  const name=relativeFile(request.file), object=revision+':'+name;
  const size=Number((await git(root,['cat-file','-s',object])).text.trim());
  if(size>2*1024*1024)throw Error('历史文件超过 2 MiB，请在外部 Git 工具查看。');
  const result=await git(root,['show','--no-ext-diff','--no-textconv',object],{partial:true});
  if(result.text.includes('\0'))throw Error('这是二进制历史文件，请查看提交差异摘要。');
  return {root,file:name,...result};
}

function writeGit(cwd,args) {
  return new Promise((resolve,reject)=>{
    execFile('git',['--literal-pathspecs','--no-pager','-C',cwd,...args],{
      encoding:'utf8',timeout:30000,maxBuffer:1024*1024,windowsHide:true,
      env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_CONFIG_COUNT:'0'},
    },(error,stdout,stderr)=>{
      if(error)return reject(Error(String(stderr||error.message).trim().slice(0,500)||'Git 操作失败'));
      resolve({text:stdout.trim()});
    });
  });
}
export async function gitWrite(request) {
  if(!request||typeof request!=='object')throw Error('Git 操作参数无效。');
  if(!['stage','unstage','commit'].includes(request.action))throw Error('只支持本地暂存和提交。');
  const root=await repoAt(request.path);
  if(request.action==='commit'){
    const message=String(request.message||'').trim();
    if(!message||message.length>200||/[\r\n\0]/.test(message))throw Error('请输入 1–200 字的单行提交说明。');
    const staged=(await git(root,['diff','--cached','--name-only','--'])).text.trim();
    if(!staged)throw Error('没有已暂存的文件，请先暂存。');
    const result=await writeGit(root,['commit','-m',message]);
    return {ok:true,root,summary:result.text};
  }
  const file=localFilePath(request.file);
  const canonical=await realpath(file).catch(async error=>{
    if(error.code!=='ENOENT')throw error;
    return path.join(await realpath(path.dirname(file)),path.basename(file));
  });
  const relative=path.relative(root,canonical);
  if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('只能操作当前仓库内的文件。');
  await writeGit(root,request.action==='stage'?['add','-A','--',relative]:['restore','--staged','--',relative]);
  return {ok:true,root,file:relative};
}
