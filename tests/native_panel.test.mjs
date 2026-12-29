import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {panelHtml,bootstrapSource,startSource,startWebUi,preparePanel,panelRpc} from '../plugin/sidecars/panel/web-ui.mjs';
import {readFile} from 'node:fs/promises';

test('official sidecar registers separate Git and file views, fixed resources and POST RPC',async()=>{
 const pages=new Map(),apis=new Map();let running=false;
 class Response {constructor(body,options){Object.assign(this,options,{body});}}
 class SidecarApp {page(path,fn){pages.set(path,fn);}api(path,fn){apis.set(path,fn);}async run(){running=true;}async close(){running=false;}}
 const app=await startWebUi({sdk:{SidecarApp,Response}});assert.equal(running,true);
 for(const path of ['/git','/files','/pdf','/pdfjs/web/viewer.html','/pdfjs/build/pdf.worker.mjs','/pdfjs/web/wasm/openjpeg.wasm','/core/preview_workbench.js','/assets/xlsx.full.min.js'])assert.ok(pages.has(path));
 assert.ok(apis.has('/rpc'));new vm.Script(bootstrapSource);new vm.Script(startSource);
 assert.ok(panelHtml().includes('/preload.js'));
 assert.ok((await pages.get('/core/preview_workbench.js')()).body.includes('embedded'));
 assert.equal((await apis.get('/rpc')({method:'runShell',args:[]})).status,400);
 await app.close();assert.equal(running,false);
 const manifest=JSON.parse(await readFile(new URL('../plugin/sidecars/panel/sidecar.json',import.meta.url),'utf8'));
 assert.equal(manifest.has_web_ui,true);assert.ok(manifest.ui_config.views.every(v=>v.entrypoint==='SIDECAR_UI_ENTRYPOINT_AUX_PANE'));
 assert.ok(!manifest.ui_config.views.flatMap(v=>v.file_extensions||[]).includes('.pdf'));
});
test('native panel context is scoped by conversation and mode, never by a global last path',async()=>{
 preparePanel({mode:'git',path:'/tmp/project-one',conversationId:'one'});
 preparePanel({mode:'git',path:'/tmp/project-two',conversationId:'two'});
 assert.equal((await panelRpc({method:'context',mode:'git',conversationId:'one'})).path,'/tmp/project-one');
 assert.equal(await panelRpc({method:'context',mode:'file',conversationId:'one'}),null);
 assert.equal(await panelRpc({method:'context',mode:'git',conversationId:'unknown'}),null);
 await assert.rejects(panelRpc({method:'asset',args:['../../secret']}),/未知/);
 assert.throws(()=>preparePanel({path:'https://evil.test'}),/本地绝对路径/);
});

test('PDF picker selection survives reload without issuing a reopen revision',async()=>{
 const {mkdtemp,writeFile,rm,realpath}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const dir=await mkdtemp(join(tmpdir(),'agcf-context-'));
 try{const path=join(dir,'paper.pdf');await writeFile(path,'%PDF-1.7\n%%EOF');preparePanel({mode:'pdf',path:dir,conversationId:'reader'});const before=await panelRpc({method:'context',mode:'pdf',conversationId:'reader'});await panelRpc({method:'rememberPdf',args:[path],conversationId:'reader'});const after=await panelRpc({method:'context',mode:'pdf',conversationId:'reader'});assert.equal(after.path,await realpath(path));assert.equal(after.revision,before.revision);assert.equal(after.requestCreated,before.created);assert.equal(await panelRpc({method:'context',mode:'pdf',conversationId:'other'}),null);
 }finally{await rm(dir,{recursive:true,force:true});}
});
