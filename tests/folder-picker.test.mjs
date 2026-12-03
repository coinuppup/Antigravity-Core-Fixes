import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chooseNavigationFolder} from '../plugin/sidecars/panel/files.mjs';

test('folder picker preserves Unicode paths, validates directories and leaves files intact',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'agcf-folder-picker-'));
  try{
    const folder=join(dir,'自定义 folder #1');await mkdir(folder);
    const file=join(folder,'keep.txt');await writeFile(file,'unchanged');
    let command;
    const picked=await chooseNavigationFolder({platform:'darwin',execute:async(...args)=>{command=args;return {stdout:folder+'/\n'};}});
    assert.equal(picked,await realpath(folder));assert.equal(command[0],'/usr/bin/osascript');assert.ok(command[2].timeout>20000);
    await assert.rejects(chooseNavigationFolder({platform:'darwin',execute:async()=>({stdout:file})}),/请选择本地文件夹/);
    await assert.rejects(chooseNavigationFolder({platform:'darwin',execute:async()=>({stdout:'https://example.org'})}),/请选择本地文件夹/);
    assert.equal(await readFile(file,'utf8'),'unchanged');
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('cancelled macOS and Windows dialogs return without selecting a directory',async()=>{
  for(const platform of ['darwin','win32']){
    let command;
    assert.equal(await chooseNavigationFolder({platform,execute:async(...args)=>{command=args;return {stdout:''};}}),null);
    assert.equal(command[0],platform==='darwin'?'/usr/bin/osascript':'powershell.exe');
    if(platform==='win32')assert.ok(command[1].includes('-STA'));
  }
});
