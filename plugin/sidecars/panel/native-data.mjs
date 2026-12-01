/* Read-only data adapter for the existing native UI bridges. No auth endpoints. */
import { readFile, realpath, stat } from 'node:fs/promises';
import { createReadStream, watch } from 'node:fs';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
function local(value) {
  if (typeof value !== 'string' || value.includes('\0')) throw Error('Invalid local path');
  if (/^file:/i.test(value)) value = fileURLToPath(value);
  if (!path.isAbsolute(value)) throw Error('Absolute local path required');
  return path.normalize(value);
}

export function createNativeData({home=homedir(),notify=()=>{},python=null}={}) {
  let watcher=null,timer=null;
  const closeWatch=()=>{watcher?.close();watcher=null;clearTimeout(timer);timer=null;};
  async function projectUri(id) {
    if(!safeId(id)||id==='outside-of-project')return null;
    try {const data=JSON.parse(await readFile(path.join(home,'.gemini/config/projects',id+'.json'),'utf8'));return data.projectResources?.resources?.flatMap(resource=>[resource.folderUri||resource.gitFolder?.folderUri]).find(uri=>typeof uri==='string'&&uri.startsWith('file:'))||null;}catch{return null;}
  }
  const methods={
    async getConversationTurns(id) {
      if(!safeId(id))return [];
      const file=path.join(home,'.gemini/antigravity/brain',id,'.system_generated/logs/transcript.jsonl');
      try{await stat(file);}catch{return [];}
      const lines=createInterface({input:createReadStream(file,{encoding:'utf8'}),crlfDelay:Infinity});
      const turns=[];
      try{for await(const line of lines){try{const step=JSON.parse(line);if(step.type!=='USER_INPUT')continue;let prompt=String(step.content||'').trim();if(prompt.includes('<USER_REQUEST>'))prompt=prompt.split('<USER_REQUEST>')[1].split('</USER_REQUEST>')[0].trim();turns.push({turnIndex:turns.length+1,stepIndex:step.step_index,createdAt:step.created_at,prompt:prompt.slice(0,300),title:prompt.split('\n')[0].slice(0,50)||'（用户输入）'});if(turns.length>=10000)break;}catch{}}}finally{lines.close();}
      return turns;
    },
    async getConversationWorkspace(id,sectionId) {
      const direct=await projectUri(sectionId);
      if(direct)return {ok:true,isProject:true,projectId:sectionId,workspaceUri:direct};
      if(!safeId(id))return {ok:true,isProject:false,workspaceUri:null};
      const file=path.join(home,'.gemini/antigravity/conversation_summaries.db');
      try{await stat(file);}catch{return {ok:true,isProject:false,workspaceUri:null};}
      let row=null;
      try{const {DatabaseSync}=await import('node:sqlite');const db=new DatabaseSync(file,{readOnly:true});try{row=db.prepare('SELECT project_id, workspace_uris FROM conversation_summaries WHERE conversation_id = ?').get(id);}finally{db.close();}}
      catch{if(python){const code='import sqlite3,json,sys,pathlib\nc=sqlite3.connect(pathlib.Path(sys.argv[1]).as_uri()+"?mode=ro",uri=True)\nr=c.execute("SELECT project_id, workspace_uris FROM conversation_summaries WHERE conversation_id=?",(sys.argv[2],)).fetchone()\nprint(json.dumps(dict(zip(["project_id","workspace_uris"],r)) if r else {}))\nc.close()';try{row=JSON.parse((await execute(python,['-c',code,file,id],{windowsHide:true,timeout:5000,maxBuffer:256*1024})).stdout);}catch{}}}
      const native=await projectUri(row?.project_id);
      let uri=native;
      if(!uri){try{uri=JSON.parse(row?.workspace_uris||'[]')[0]||null;}catch{uri=typeof row?.workspace_uris==='string'&&row.workspace_uris.startsWith('file:')?row.workspace_uris:null;}}
      return {ok:true,isProject:!!row?.project_id&&row.project_id!=='outside-of-project',projectId:row?.project_id||null,workspaceUri:uri};
    },
    async resolveFilePath(raw) {try{const file=await realpath(local(raw));return {path:file,isHealed:false,isFile:(await stat(file)).isFile()};}catch{return {path:raw,isHealed:false,isFile:false};}},
    async watchWorkspace(raw) {
      const directory=await realpath(local(raw));if(!(await stat(directory)).isDirectory())return false;
      closeWatch();
      watcher=watch(directory,{recursive:true},(eventType,filename)=>{if(filename&&/\.(tmp|crswap)$/.test(filename))return;clearTimeout(timer);timer=setTimeout(()=>{void Promise.resolve(notify({workspacePath:directory,eventType,filename:filename?.toString()||''})).catch(()=>{});},300);});
      watcher.on('error',closeWatch);return true;
    },
    async unwatchWorkspace(){closeWatch();return true;},
    async copyFilesToClipboard(values) {
      if(!Array.isArray(values)||values.length>100)return false;
      const files=[];for(const value of values){try{files.push(await realpath(local(value)));}catch{}}
      if(!files.length)return false;
      if(process.platform==='darwin') {
        const script='on run argv\nset filesToCopy to {}\nrepeat with p in argv\nset end of filesToCopy to POSIX file (contents of p)\nend repeat\nset the clipboard to filesToCopy\nend run';
        await execute('/usr/bin/osascript',['-e',script,'--',...files],{timeout:5000});return true;
      }
      if(process.platform==='win32') {
        const script='Add-Type -AssemblyName System.Windows.Forms; $paths=ConvertFrom-Json ([Console]::In.ReadToEnd()); $list=New-Object System.Collections.Specialized.StringCollection; foreach($p in $paths){[void]$list.Add($p)}; [System.Windows.Forms.Clipboard]::SetFileDropList($list)';
        await new Promise((resolve,reject)=>{const child=execFile('powershell.exe',['-NoProfile','-NonInteractive','-Sta','-Command',script],{windowsHide:true,timeout:5000},error=>error?reject(error):resolve());child.stdin.end(JSON.stringify(files));});return true;
      }
      return false;
    }
  };
  return {has:method=>Object.hasOwn(methods,method),dispatch:(method,args)=>methods[method](...args),dispose:closeWatch};
}
