import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,rm,symlink,realpath,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {globalFolders} from '../plugin/sidecars/panel/global-folders.mjs';
test('common directories persist without chat scope, deduplicate, validate and remove',async()=>{const temp=await mkdtemp(join(tmpdir(),'agcf-folders-'));const before=process.env.AGCF_RESEARCH_DATA_DIR;process.env.AGCF_RESEARCH_DATA_DIR=temp;try{const directory=join(temp,'共享目录');await mkdir(directory);await globalFolders({action:'add',path:directory});await globalFolders({action:'add',path:directory});assert.equal((await globalFolders()).roots.length,1);assert.equal((await globalFolders()).roots[0].kind,'global');await assert.rejects(globalFolders({action:'add',path:'relative'}));await globalFolders({action:'remove',path:directory});assert.equal((await globalFolders()).roots.length,0);}finally{if(before===undefined)delete process.env.AGCF_RESEARCH_DATA_DIR;else process.env.AGCF_RESEARCH_DATA_DIR=before;await rm(temp,{recursive:true,force:true});}});

async function isolated(run){
 const temp=await realpath(await mkdtemp(join(tmpdir(),'agcf-folders-regression-')));const before=process.env.AGCF_RESEARCH_DATA_DIR;process.env.AGCF_RESEARCH_DATA_DIR=temp;
 try{await run(temp);}finally{if(before===undefined)delete process.env.AGCF_RESEARCH_DATA_DIR;else process.env.AGCF_RESEARCH_DATA_DIR=before;await rm(temp,{recursive:true,force:true});}
}
test('deleted directories can be removed, including when a parent became a file',()=>isolated(async temp=>{
 const parent=join(temp,'parent'),path=join(parent,'nested');await mkdir(path,{recursive:true});await globalFolders({action:'add',path});await rm(parent,{recursive:true});await writeFile(parent,'replaced');await globalFolders({action:'remove',path});assert.equal((await globalFolders()).roots.length,0);
}));
test('replaced symlink at a stored path removes that entry rather than its new target',()=>isolated(async temp=>{
 const first=join(temp,'first'),second=join(temp,'second');await mkdir(first);await mkdir(second);await globalFolders({action:'add',path:first});await globalFolders({action:'add',path:second});await rm(first,{recursive:true});await symlink(second,first,'dir');await globalFolders({action:'remove',path:first});const roots=(await globalFolders()).roots;assert.equal(roots.length,1);assert.equal(roots[0].root,await realpath(second));
}));
test('aliases deduplicate and can remove the canonical directory',()=>isolated(async temp=>{
 const path=join(temp,'directory'),alias=join(temp,'alias');await mkdir(path);await symlink(path,alias,'dir');await globalFolders({action:'add',path});await globalFolders({action:'add',path:alias});assert.equal((await globalFolders()).roots.length,1);await globalFolders({action:'remove',path:alias});assert.equal((await globalFolders()).roots.length,0);
}));
test('concurrent additions and immediate read keep all updates; failed mutations do not poison queue',()=>isolated(async temp=>{
 const paths=Array.from({length:8},(_,i)=>join(temp,'folder-'+i));await Promise.all(paths.map(path=>mkdir(path)));await assert.rejects(globalFolders({action:'add',path:temp+'-missing'}));const writes=paths.map(path=>globalFolders({action:'add',path}));const read=globalFolders();await Promise.all(writes);assert.equal((await read).roots.length,paths.length);
}));
test('queued writes retain the data directory selected at invocation',()=>isolated(async temp=>{
 const first=join(temp,'state-first'),second=join(temp,'state-second'),path=join(temp,'directory');await mkdir(path);process.env.AGCF_RESEARCH_DATA_DIR=first;const one=globalFolders({action:'add',path});process.env.AGCF_RESEARCH_DATA_DIR=second;const two=globalFolders({action:'add',path});await Promise.all([one,two]);assert.equal((await globalFolders()).roots.length,1);process.env.AGCF_RESEARCH_DATA_DIR=first;assert.equal((await globalFolders()).roots.length,1);
}));
