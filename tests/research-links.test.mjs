import test from 'node:test';
import {EventEmitter} from 'node:events';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {readerIntegrationState,queueChatQuote,acknowledgeChatQuote} from '../plugin/sidecars/panel/reader-settings.mjs';
import {readerWindowUrl,openReaderWindow,nativeWindowOperation} from '../plugin/sidecars/panel/reader-window.mjs';
import {loadAiConfig,saveAiConfig,getSafeAiConfig} from '../plugin/sidecars/panel/research/pdf/ai_chat.mjs';

test('quotes survive polling without an editor and are acknowledged only by the bound conversation',async()=>{
 const a='quote-a-'+Date.now(),b='quote-b-'+Date.now();
 await readerIntegrationState(a);await readerIntegrationState(b);
 const first=queueChatQuote(a,'paper A P.4 selected text'),second=queueChatQuote(a,'paper A P.5');
 assert.equal(first.mode,'queued');
 assert.equal((await readerIntegrationState(a)).quoteId,first.quoteId);
 assert.equal((await readerIntegrationState(a)).quoteId,first.quoteId);
 assert.equal((await readerIntegrationState(b)).quote,undefined);
 assert.equal(acknowledgeChatQuote(b,first.quoteId).ok,false);
 assert.equal(acknowledgeChatQuote(a,second.quoteId).ok,false);
 assert.equal(acknowledgeChatQuote(a,first.quoteId).ok,true);
 assert.equal((await readerIntegrationState(a)).quoteId,second.quoteId);
 acknowledgeChatQuote(a,second.quoteId);
 assert.equal((await readerIntegrationState(a)).quote,undefined);
 assert.equal(queueChatQuote('not-connected','quote').mode,'clipboard');
});
test('research follows the selected Zotero translation profile without copying its secret to local config',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'agcf-shared-model-'));
 const previous=process.env.AGCF_ZOTERO_PROFILE;
 process.env.AGCF_ZOTERO_PROFILE=dir;
 const prefs=(key,model)=>'user_pref("extensions.zotero.pdf2zhpro.selectionApiKey", "chosen");\nuser_pref("extensions.zotero.pdf2zhpro.llmApis", '+JSON.stringify(JSON.stringify([{key:'chosen',service:'openai',apiProtocol:'auto',apiUrl:'https://example.invalid/v1',model,apiKey:key}]))+');\n';
 try {
  await writeFile(join(dir,'prefs.js'),prefs('secret-one','model-one'));
  let cfg=loadAiConfig({dataDir:dir}),active=cfg.profiles.find(p=>p.id===cfg.activeProfileId);
  assert.equal(active.source,'zotero_translation');assert.equal(active.apiKey,'secret-one');
  const safe=getSafeAiConfig({dataDir:dir});assert.notEqual(safe.profiles[0].apiKey,'secret-one');
  saveAiConfig({tools:{enableRenderPage:false}},{dataDir:dir});
  assert.equal((await readFile(join(dir,'ai-config.json'),'utf8')).includes('secret-one'),false);
  await writeFile(join(dir,'prefs.js'),prefs('secret-two','model-two'));
  cfg=loadAiConfig({dataDir:dir});active=cfg.profiles.find(p=>p.id===cfg.activeProfileId);
  assert.equal(active.apiKey,'secret-two');assert.equal(active.model,'model-two');assert.equal(cfg.tools.enableRenderPage,false);
 }finally {if(previous===undefined)delete process.env.AGCF_ZOTERO_PROFILE;else process.env.AGCF_ZOTERO_PROFILE=previous;await rm(dir,{recursive:true,force:true});}
});
test('independent windows keep loopback authentication and conversation binding on macOS and Windows',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'agcf-window-test-'));try{
 const env={ANTIGRAVITY_SIDECAR_WEB_PORT:'43210',ANTIGRAVITY_SIDECAR_UI_TOKEN:'test-only',PROGRAMFILES:'C:/Program Files'};
 const input={route:'/workbench',source:'C:/papers/有 空格.pdf',workspace:'["file:///C:/papers"]'};
 const url=new URL(readerWindowUrl(input,'chat-one',env));assert.equal(url.origin,'http://127.0.0.1:43210');assert.equal(url.searchParams.get('conversationId'),'chat-one');assert.equal(url.searchParams.get('source'),input.source);
 assert.throws(()=>readerWindowUrl({route:'https://elsewhere.invalid'},'',env),/未知/);
 assert.throws(()=>readerWindowUrl({},'',{}),/运行中/);
 for(const platform of ['darwin','win32']){
  let call;const result=await openReaderWindow(input,'chat-one',{env,platform,directory,ensure:async()=>'/fixture/native-python',launch:(file,args,options)=>{call={file,args};const child=new EventEmitter();child.unref=()=>{};setTimeout(async()=>{const config=JSON.parse(await readFile(options.env.AGCF_NATIVE_WINDOW_CONFIG,'utf8'));const id=new URL(config.url).searchParams.get('windowId');assert.throws(()=>nativeWindowOperation('ready',{windowId:id},'other-chat'),/失效/);nativeWindowOperation('ready',{windowId:id},'chat-one');},5);return child;}});
  assert.equal(result.mode,'plugin-window');assert.equal(call.file,'/fixture/native-python');assert.ok(call.args[0].endsWith('native-window.py'));assert.equal(nativeWindowOperation('state',{windowId:result.windowId},'chat-one').state,'ready');
  nativeWindowOperation('request-dock',{windowId:result.windowId},'chat-one');assert.equal(nativeWindowOperation('state',{windowId:result.windowId},'chat-one').state,'dock-requested');

 } }finally{await rm(directory,{recursive:true,force:true});}
});
