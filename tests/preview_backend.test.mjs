import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,mkdir,symlink,truncate,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {inspectFile} from '../plugin/sidecars/panel/preview-files.mjs';
import {dispatch} from '../plugin/sidecars/panel/files.mjs';
import {gitRead,gitWrite} from '../plugin/sidecars/panel/git-reader.mjs';
const helperSource=await readFile(new URL('../core/preview_helpers.js',import.meta.url),'utf8');
const window={};vm.runInNewContext(helperSource,{window,URL});const helpers=window.__agcfPreviewHelpers;
const fixture=async fn=>{const dir=await mkdtemp(join(tmpdir(),'agcf-preview-test-'));try{await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}};
test('local paths preserve #, ?, percent, spaces and Unicode without double decoding',()=>{
 for(const path of ['/tmp/报告 #1?.csv','/tmp/100%25.csv']){
  assert.equal(helpers.normalizePath(path),path);assert.equal(helpers.normalizePath(pathToFileURL(path).href),path);
 }
 assert.equal(helpers.basename('/tmp/子目录/a.xlsx'),'a.xlsx');assert.equal(helpers.basename('C:\\files\\a.xlsx'),'a.xlsx');
 for(const path of ['https://evil/x.csv','file://remote/x.csv','relative.csv'])assert.equal(helpers.normalizePath(path),null);
});
test('image layout fits tall images and accounts for rotation',()=>{
 const tall=helpers.computeImageDisplayMetrics({naturalWidth:1000,naturalHeight:20000,viewportWidth:800,viewportHeight:600,fitMode:true,rotation:0});assert.ok(tall.rotatedHeight<=568);
 const rotated=helpers.computeImageDisplayMetrics({naturalWidth:100,naturalHeight:50,viewportWidth:800,viewportHeight:600,fitMode:false,zoom:2,rotation:90});assert.equal(rotated.rotatedWidth,100);assert.equal(rotated.rotatedHeight,200);
});
test('file inspection handles Unicode text, directories, binary, images and native documents',()=>fixture(async dir=>{
 const text=join(dir,'报告 #1?.txt');await writeFile(text,'hello 文本');assert.equal((await inspectFile(pathToFileURL(text).href)).text,'hello 文本');
 assert.equal((await inspectFile(dir)).kind,'directory');
 const png=join(dir,'image.png');await writeFile(png,Buffer.from([137,80,78,71]));assert.equal((await inspectFile(png)).mime,'image/png');
 const binary=join(dir,'thing.bin');await writeFile(binary,Buffer.from([0,1,2]));assert.equal((await inspectFile(binary)).kind,'binary');
 for(const ext of ['md','pdf']){const file=join(dir,'file.'+ext);await writeFile(file,'test');assert.equal((await inspectFile(file)).kind,ext==='pdf'?'pdf':'native');}
 const html=join(dir,'untrusted.html');await writeFile(html,'<script>alert(1)</script>');assert.equal((await inspectFile(html)).kind,'text');
 await assert.rejects(inspectFile('https://evil.test/a'),/本地绝对路径/);
}));
test('large text is explicitly truncated and oversized images rejected',()=>fixture(async dir=>{
 const text=join(dir,'large.txt');await writeFile(text,'x'.repeat(3*1024*1024));const out=await inspectFile(text);assert.equal(out.truncated,true);assert.equal(out.text.length,2*1024*1024);
 const png=join(dir,'large.png');await writeFile(png,'x');await truncate(png,26*1024*1024);await assert.rejects(inspectFile(png),/25 MiB/);
}));
test('CSV bridge reads special paths and complete directory entries',()=>fixture(async dir=>{
 const csv=join(dir,'实验 #1?.csv');await writeFile(csv,'x,y\n1,2\n');assert.equal(await dispatch('readFileText',[csv]),'x,y\n1,2\n');
 for(const name of ['.git','node_modules','__pycache__','.idea'])await mkdir(join(dir,name));
 const names=(await dispatch('readDirEntries',[dir])).map(e=>e.name);for(const name of ['.git','node_modules','__pycache__','.idea'])assert.ok(names.includes(name));
}));
function git(dir,...args){return execFileSync('git',['-C',dir,...args],{encoding:'utf8',env:{...process.env,GIT_AUTHOR_NAME:'Preview Test',GIT_AUTHOR_EMAIL:'test@example.invalid',GIT_COMMITTER_NAME:'Preview Test',GIT_COMMITTER_EMAIL:'test@example.invalid'}}).trim();}
test('Git reads history, commit diff, file and working diff without touching branch/index/worktree',()=>fixture(async dir=>{
 git(dir,'init','-q','-b','main');const file='报告 #1.txt';await writeFile(join(dir,file),'first\n');git(dir,'add','--',file);git(dir,'commit','-qm','first');const initial=git(dir,'rev-parse','HEAD');
 await writeFile(join(dir,file),'second\n');git(dir,'add','--',file);git(dir,'commit','-qm','second');git(dir,'branch','another');
 await writeFile(join(dir,file),'third\n');const before=await readFile(join(dir,'.git/index'));const status=git(dir,'status','--porcelain');
 const workingStatus=await gitRead({action:'status',path:join(dir,file)});assert.equal(workingStatus.root,await realpath(dir));assert.equal(workingStatus.clean,false);assert.match(workingStatus.text,/报告 #1.txt/);
 const history=await gitRead({action:'history',path:join(dir,file)});assert.equal(history.commits.length,2);assert.equal(history.commits[0].subject,'second');
 const commit=await gitRead({action:'commit',path:dir,commit:history.commits[0].id});assert.ok(commit.text.includes('+second'));assert.ok(commit.files.includes(file));
 const summary=await gitRead({action:'commit',path:dir,commit:history.commits[0].id,summaryOnly:true});assert.ok(!summary.text.includes('diff --git'));assert.ok(summary.text.includes('second'));assert.equal(summary.stats.find(s=>s.file===file).added,1);assert.equal(summary.stats.find(s=>s.file===file).deleted,1);
 const scoped=await gitRead({action:'diff',path:dir,commit:history.commits[0].id,file});assert.ok(scoped.text.includes('+second'));
 const old=await gitRead({action:'file',path:dir,commit:initial,file});assert.equal(old.text,'first\n');
 assert.ok((await gitRead({action:'working',path:dir})).text.includes('+third'));
 assert.equal((await gitRead({action:'history',path:dir,ref:'refs/heads/another'})).commits.length,2);
 assert.equal(git(dir,'branch','--show-current'),'main');assert.equal(git(dir,'status','--porcelain'),status);assert.deepEqual(await readFile(join(dir,'.git/index')),before);
 assert.equal(await readFile(join(dir,file),'utf8'),'third\n');
 await assert.rejects(gitRead({action:'checkout',path:dir}),/只读/);
 await assert.rejects(gitRead({action:'history',path:dir,ref:'--all'}),/分支不存在/);
 await assert.rejects(gitRead({action:'file',path:dir,commit:initial,file:'../secret'}),/仓库内/);
 await assert.rejects(gitRead({action:'commit',path:dir,commit:'HEAD; touch x'}),/有效提交/);
}));
test('Git local stage, unstage and commit keep file scope and validate input',()=>fixture(async dir=>{
 git(dir,'init','-q','-b','main');git(dir,'config','user.name','Preview Test');git(dir,'config','user.email','test@example.invalid');
 const file=join(dir,'报告 #1.txt');await writeFile(file,'first\n');git(dir,'add','--','报告 #1.txt');git(dir,'commit','-qm','initial');
 await writeFile(file,'second\n');
 await assert.rejects(gitWrite({action:'stage',path:file,file:join(dir,'..','outside.txt')}),/仓库内/);
 await gitWrite({action:'stage',path:file,file});assert.notEqual(git(dir,'diff','--cached','--name-only'),'');
 await gitWrite({action:'unstage',path:file,file});assert.equal(git(dir,'diff','--cached','--name-only'),'');
 await assert.rejects(gitWrite({action:'commit',path:file,message:'empty'}),/没有已暂存/);
 await gitWrite({action:'stage',path:file,file});
 await assert.rejects(gitWrite({action:'commit',path:file,message:'bad\nmessage'}),/单行/);
 await gitWrite({action:'commit',path:file,message:'update report'});
 assert.equal(git(dir,'log','-1','--format=%s'),'update report');assert.equal(git(dir,'status','--porcelain'),'');
 await rm(file);await gitWrite({action:'stage',path:file,file});assert.notEqual(git(dir,'diff','--cached','--name-only'),'');
 await gitWrite({action:'unstage',path:file,file});assert.equal(git(dir,'diff','--cached','--name-only'),'');
}));
test('Git empty repo and nonrepository report recoverable states',()=>fixture(async dir=>{
 await assert.rejects(gitRead({action:'history',path:dir}),/不属于 Git/);git(dir,'init','-q');assert.equal((await gitRead({action:'history',path:dir})).empty,true);
}));

test('lightweight table coordinates cover all Excel rows and columns',()=>{
 const u=helpers.tableCoordinates;
 for(const address of ['A1','Z99','AA100','XFD1048576'])assert.equal(u.encode_cell(u.decode_cell(address)),address);
 assert.equal(u.decode_range('$B$3:$D$9').s.r,2);
});

test('unified diff distinguishes file headers from real additions and tracks line numbers',()=>{
 const rows=helpers.diffLines('diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -3,2 +3,2 @@\n same\n-old\n+new\n');
 assert.equal(rows.filter(r=>r.type==='add').length,1);assert.equal(rows.filter(r=>r.type==='del').length,1);
 assert.equal(rows.find(r=>r.type==='del').oldLine,4);assert.equal(rows.find(r=>r.type==='add').newLine,4);
 const content=helpers.diffLines('@@ -1 +1 @@\n--- a/text\n+++ b/text');assert.equal(content[1].type,'del');assert.equal(content[2].type,'add');
});
